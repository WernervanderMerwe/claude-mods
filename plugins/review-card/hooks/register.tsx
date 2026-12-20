import { atom, read } from 'claude-code'
import type { Register } from 'claude-code'

import type { CardItem, CardItemType, CopiedMark, HistoryView } from '../types'
import {
  answer, answerLabel, collapsedLine, emptyState, focusLine, focused, history, historyLine, isMinimised, list, mirrorTurn, post, reopen, step, takeAnswers,
  toggleMinimised, update,
} from './store'

const COPIED_MS = 10_000

const card = atom({ plugin: 'review-card', key: 'items' } as const, emptyState())

// The Copy flash is its own atom so it never lands in the persisted card.
// Keyed by item id + command text so a rewrite drops the mark; the token restarts the 10s on a re-press.
const copiedAtom = atom({ plugin: 'review-card', key: 'copied' } as const, null as CopiedMark | null)

// History view is UI state only: not persisted with the transcript.
const historyAtom = atom({ plugin: 'review-card', key: 'history' } as const, { open: false } as HistoryView)

const TYPES: CardItemType[] = ['decision', 'instruction', 'fyi', 'warning']

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.tool.register({
      name: 'card_post',
      description:
        'Post one item to the review card above the prompt. type: decision | instruction | fyi | warning. title is one line; body is at most 10 lines; commands only for instruction items.',
      inputSchema: {
        type: 'object',
        properties: {
          type: { type: 'string', enum: TYPES },
          title: { type: 'string' },
          body: { type: 'string' },
          commands: { type: 'array', items: { type: 'string' } },
          blocking: { type: 'boolean' },
        },
        required: ['type', 'title', 'body'],
      },
      isDeferred: false,
    })
    await $.tool.register({
      name: 'card_list',
      description: 'List review card items as JSON, optionally only those with status open or done.',
      inputSchema: { type: 'object', properties: { status: { type: 'string', enum: ['open', 'done'] } } },
      isDeferred: false,
    })
    await $.tool.register({
      name: 'card_update',
      description:
        'Rewrite an existing review card item in place (same 10-line body cap), focus it and expand the card. Use it to answer an "expand <id>" request.',
      inputSchema: {
        type: 'object',
        properties: { id: { type: 'string' }, title: { type: 'string' }, body: { type: 'string' } },
        required: ['id'],
      },
      isDeferred: false,
    })
    return next(e)
  })

  // Mirror a turn's recap and ask onto the card. Never blocks or changes the wrap_up result.
  on('tool.call', { tool: 'mcp__ccd_turn__wrap_up' }, async ($, e, next) => {
    const r = await next(e)
    try {
      const input = e as unknown as { ask?: string; recap?: string }
      const state = mirrorTurn(await read($, card), input, Date.now())
      if (state) await $.state.set({ plugin: 'review-card', key: 'items' }, state, { lasts: 'transcript' })
    } catch {
      // a failed mirror must not touch the tool result
    }
    return r
  })

  on('tool.run', { tool: 'mcp__review-card__card_update' }, async ($, e) => {
    const input = e as unknown as { id?: string; title?: string; body?: string }
    const result = update(await read($, card), String(input.id ?? ''), { title: input.title, body: input.body })
    if ('error' in result) return { deny: result.error }
    await $.state.set({ plugin: 'review-card', key: 'items' }, result.state, { lasts: 'transcript' })
    return { result: `updated ${result.item.id}` }
  })

  on('tool.run', { tool: 'mcp__review-card__card_post' }, async ($, e) => {
    const input = e as unknown as {
      type?: CardItemType
      title?: string
      body?: string
      commands?: string[]
      blocking?: boolean
    }
    if (!input.type || !TYPES.includes(input.type)) return { deny: `type must be one of ${TYPES.join(', ')}` }
    const state = await read($, card)
    const result = post(
      state,
      { type: input.type, title: String(input.title ?? ''), body: String(input.body ?? ''), commands: input.commands, blocking: input.blocking },
      Date.now(),
    )
    if ('error' in result) return { deny: result.error }
    await $.state.set({ plugin: 'review-card', key: 'items' }, result.state, { lasts: 'transcript' })
    return { result: `posted ${result.item.id}` }
  })

  on('tool.run', { tool: 'mcp__review-card__card_list' }, async ($, e) => {
    const { status } = e as unknown as { status?: CardItem['status'] }
    return { result: JSON.stringify(list(await read($, card), status)) }
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const state = await read($, card)
    // The band stays once the session has any item; with none open it is just the heading and History.
    if (state.items.length === 0 || e.props.hasSurvey) return next(e)
    const line = collapsedLine(state) ?? '0 open'
    const first = focused(state)
    const multiple = list(state, 'open').length > 1
    const { Box, Button, Text } = $.ui.resolve(e)

    const minimised = isMinimised(state)
    const copied = await read($, copiedAtom)
    const hist = await read($, historyAtom)

    const press = async () => {
      if (!first) return
      const result = answer(await read($, card), first.id, Date.now())
      // answer() targets the id rendered here, which is the focused item.
      if ('error' in result) return
      await $.state.set({ plugin: 'review-card', key: 'items' }, result.state, { lasts: 'transcript' })
      if (first.type === 'decision' && first.blocking) {
        await $.prompt.submit({ text: `yes ${first.id}`, consent: `Pressed Yes on ${first.id}` })
      }
    }

    const move = (dir: 1 | -1) => async () => {
      await $.state.set({ plugin: 'review-card', key: 'items' }, step(await read($, card), dir), { lasts: 'transcript' })
    }

    const toggle = async () => {
      await $.state.set({ plugin: 'review-card', key: 'items' }, toggleMinimised(await read($, card)), { lasts: 'transcript' })
    }

    // Put a request in the box for the person to edit or send; keep what they already typed.
    const fillRequest = async (request: string) => {
      const { text } = await $.prompt.read()
      const lead = text === '' || /\s$/.test(text) ? '' : ' '
      await $.prompt.fill({ text: `${lead}${request} `, mode: 'append' })
    }

    const expand = async () => {
      if (first) await fillRequest(`expand ${first.id}`)
    }

    const toggleHistory = async () => {
      await $.state.set({ plugin: 'review-card', key: 'history' }, { open: !hist.open })
    }

    const openHistoryItem = (id: string) => async () => {
      await $.state.set({ plugin: 'review-card', key: 'history' }, { open: true, itemId: id })
    }

    const backToList = async () => {
      await $.state.set({ plugin: 'review-card', key: 'history' }, { open: true })
    }

    const doReopen = (id: string) => async () => {
      const result = reopen(await read($, card), id, Date.now())
      if ('error' in result) return
      await $.state.set({ plugin: 'review-card', key: 'items' }, result.state, { lasts: 'transcript' })
      await $.state.set({ plugin: 'review-card', key: 'history' }, { open: false })
      await fillRequest(`reopen ${id}`)
    }

    // `trailing` is the answer button, drawn at the right end of the last command row.
    const commandRows = (item: CardItem, trailing?: JSX.Element) =>
      item.commands?.map((cmd, idx, all) => {
        const isCopied = copied?.id === item.id && copied.command === cmd
        const isLast = idx === all.length - 1
        const copy = (
          <Button
              key={`copy-${idx}`}
              label={isCopied ? 'Copied ✓' : 'Copy'}
              variant={isCopied ? 'primary' : 'secondary'}
              onPress={async p => {
                await $.ui.copy({ text: cmd, surface: p.surface })
                const token = Date.now()
                await $.state.set({ plugin: 'review-card', key: 'copied' }, { id: item.id, command: cmd, token })
                $.clock.after(COPIED_MS, async () => {
                  const now = await read($, copiedAtom)
                  // Only clear our own mark; a later press has a newer token.
                  if (now?.id === item.id && now.command === cmd && now.token === token) {
                    await $.state.set({ plugin: 'review-card', key: 'copied' }, null)
                  }
                })
              }}
            />
        )
        return (
          <Box key={`cmd-${idx}`} justifyContent="space-between" gap="sm">
            <Text>{cmd}</Text>
            {isLast && trailing ? (
              <Box gap="sm">
                {copy}
                {trailing}
              </Box>
            ) : (
              copy
            )}
          </Box>
        )
      })

    // The expanded card: the answer button rides the right end of the last row.
    const expandedRows = (item: CardItem) => {
      const answerButton = <Button key={item.id} label={answerLabel(item.type)} onPress={press} />
      const lines = item.body === '' ? [] : item.body.split('\n')
      const hasCommands = (item.commands?.length ?? 0) > 0
      return (
        <Box flexDirection="column">
          {lines.map((l, idx) =>
            idx === lines.length - 1 && !hasCommands ? (
              <Box key={`line-${idx}`} justifyContent="space-between" gap="sm">
                <Text>{l}</Text>
                {answerButton}
              </Box>
            ) : (
              <Text key={`line-${idx}`}>{l}</Text>
            ),
          )}
          {commandRows(item, answerButton)}
          {lines.length === 0 && !hasCommands && (
            <Box justifyContent="flex-end">{answerButton}</Box>
          )}
        </Box>
      )
    }

    const shown = hist.open ? state.items.find(i => i.id === hist.itemId && i.status === 'done') : undefined

    const historyView = shown ? (
      <Box flexDirection="column">
        {shown.body !== '' && <Text>{shown.body}</Text>}
        {commandRows(shown)}
      </Box>
    ) : (
      <Box flexDirection="column">
        {history(state).map(i => (
          <Button key={`hist-${i.id}`} label={`${i.id} ${i.answer ?? ''}: ${i.title}`} onPress={openHistoryItem(i.id)} />
        ))}
      </Box>
    )

    return (
      <Box flexDirection="column">
        <Box justifyContent="space-between" gap="sm">
          <Text>{shown ? historyLine(shown) : line}</Text>
          <Box gap="sm">
            {shown && <Button key={`reopen-${shown.id}`} label="Reopen" onPress={doReopen(shown.id)} />}
            {shown && <Button key="hist-back" label="Back" onPress={backToList} />}
            {!shown && first && multiple && <Button key="prev" label="‹" onPress={move(-1)} />}
            {!shown && first && multiple && <Button key="next" label="›" onPress={move(1)} />}
            {!shown && first && minimised && <Button key={first.id} label={answerLabel(first.type)} onPress={press} />}
            {!shown && first && <Button key={`expand-${first.id}`} label="Expand" onPress={expand} />}
            <Button key="history" label="History" variant={hist.open ? 'primary' : 'secondary'} onPress={toggleHistory} />
            {first && <Button key="toggle" label={minimised ? '⌃' : '⌄'} onPress={toggle} />}
          </Box>
        </Box>
        {hist.open
          ? historyView
          : first && !minimised && expandedRows(first)}
      </Box>
    )
  })

  on('prompt.submit', async ($, e, next) => {
    const current = await read($, card)
    const { state, line } = takeAnswers(current)
    const focus = focusLine(current)
    const added = [line, focus].filter((l): l is string => l !== null)
    if (added.length === 0) return next(e)
    if (line !== null) await $.state.set({ plugin: 'review-card', key: 'items' }, state, { lasts: 'transcript' })
    return next({ ...e, context: [...(e.context ?? []), ...added] })
  })
}
