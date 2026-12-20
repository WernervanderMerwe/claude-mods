import { atom, read } from 'claude-code'
import type { Hook, Register } from 'claude-code'

import type { CardItem, CardItemType, CardState, CopiedMark, HistoryView } from '../types'
import { shouldBlock } from './stop'
import {
  answer, answerLabel, answerNow, collapsedLine, emptyState, focusLine, focused, history, historyLine, isMinimised, list, mirrorTurn, post, reopen, step,
  takeAnswers, toggleMinimised, update,
} from './store'

const COPIED_MS = 10_000

const card = atom({ plugin: 'review-card', key: 'items' } as const, emptyState())

// The Copy flash is its own atom so it never lands in the persisted card.
// Keyed by item id + command text so a rewrite drops the mark; the token restarts the 10s on a re-press.
const copiedAtom = atom({ plugin: 'review-card', key: 'copied' } as const, null as CopiedMark | null)

// History view is UI state only: not persisted with the transcript.
const historyAtom = atom({ plugin: 'review-card', key: 'history' } as const, { open: false } as HistoryView)

const TYPES: CardItemType[] = ['decision', 'instruction', 'fyi', 'warning']
const ANSWERS = ['yes', 'ack', 'done'] as const

// The engine forbids passing `$` around, so these small view functions get what they need through
// `View`: the Copy mark, the resolved components and a copy handler built where `$` is in scope.
type Parts = ReturnType<Parameters<Hook<'ui.render'>>[0]['ui']['resolve']>
type View = { copied: CopiedMark | null; ui: Parts; copyCommand: (item: CardItem, cmd: string, surface: unknown) => Promise<void> }

// One row per command; `trailing` is the answer button, drawn at the right end of the last row.
function commandRows({ copied, ui: { Box, Button, Text }, copyCommand }: View, item: CardItem, trailing?: JSX.Element) {
  return item.commands?.map((cmd, idx, all) => {
    const isCopied = copied?.id === item.id && copied.command === cmd
    const copy = (
      <Button
        key={`copy-${idx}`}
        label={isCopied ? 'Copied ✓' : 'Copy'}
        variant={isCopied ? 'primary' : 'secondary'}
        onPress={p => copyCommand(item, cmd, p.surface)}
      />
    )
    return (
      <Box key={`cmd-${idx}`} justifyContent="space-between" gap="sm">
        <Text>{cmd}</Text>
        {idx === all.length - 1 && trailing ? (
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
}

// The expanded card: the answer button rides the right end of the last row.
function expandedRows(view: View, item: CardItem, press: () => Promise<void>) {
  const { Box, Button, Text } = view.ui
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
      {commandRows(view, item, answerButton)}
      {lines.length === 0 && !hasCommands && <Box justifyContent="flex-end">{answerButton}</Box>}
    </Box>
  )
}

// The History view: the list of done items, or one of them drawn like its card.
function historyView(view: View, state: CardState, shown: CardItem | undefined, open: (id: string) => () => Promise<void>) {
  const { Box, Button, Text } = view.ui
  if (shown) {
    return (
      <Box flexDirection="column">
        {shown.body !== '' && shown.body.split('\n').map((l, idx) => <Text key={`hline-${idx}`}>{l}</Text>)}
        {commandRows(view, shown)}
      </Box>
    )
  }
  return (
    <Box flexDirection="column">
      {history(state).map(i => (
        <Button key={`hist-${i.id}`} label={`${i.id} ${i.answer ?? ''}: ${i.title}`} onPress={open(i.id)} />
      ))}
    </Box>
  )
}

// Whether this turn touched the card (or wrap_up, which mirrors to it). Module memory, reset per prompt.
let usedCard = false

export const register: Register = on => {
  on('tool.call', async ($, e, next) => {
    const tool = (e as unknown as { tool?: string }).tool
    if (tool === 'mcp__ccd_turn__wrap_up' || tool?.startsWith('mcp__review-card__card_')) usedCard = true
    return next(e)
  })

  // Long reply and no card call this turn: block the stop once (stop_hook_active ends the loop).
  on('classic.Stop', async ($, e, next) => {
    const d = shouldBlock({ text: e.last_assistant_message, usedCard, stopHookActive: e.stop_hook_active })
    return d.block ? { ...(await next(e)), block: d.reason } : next(e)
  })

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
    await $.tool.register({
      name: 'card_answer',
      description: "Mark a card item answered when Werner answered it in chat, e.g. 'this counts as yes on ac9'.",
      inputSchema: {
        type: 'object',
        properties: { id: { type: 'string' }, answer: { type: 'string', enum: [...ANSWERS] }, note: { type: 'string' } },
        required: ['id'],
      },
      isDeferred: false,
    })
    return next(e)
  })

  // Mirror a turn's recap and ask onto the card. Never blocks or changes the wrap_up result.
  // No lock exists: the read is the last await before the write, so a card_post or button press can
  // only slip in between the read and the set if the engine interleaves them there.
  on('tool.call', { tool: 'mcp__ccd_turn__wrap_up' }, async ($, e, next) => {
    const r = await next(e)
    try {
      const input = e as unknown as { ask?: string; recap?: string }
      const state = mirrorTurn(await read($, card), input, Date.now())
      await $.state.set({ plugin: 'review-card', key: 'items' }, state, { lasts: 'transcript' })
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
    const result = post(
      await read($, card),
      { type: input.type, title: String(input.title ?? ''), body: String(input.body ?? ''), commands: input.commands, blocking: input.blocking },
      Date.now(),
    )
    if ('error' in result) return { deny: result.error }
    await $.state.set({ plugin: 'review-card', key: 'items' }, result.state, { lasts: 'transcript' })
    return { result: `posted ${result.item.id}` }
  })

  on('tool.run', { tool: 'mcp__review-card__card_answer' }, async ($, e) => {
    const input = e as unknown as { id?: string; answer?: string; note?: string }
    if (input.answer !== undefined && !(ANSWERS as readonly string[]).includes(input.answer)) {
      return { deny: `answer must be one of ${ANSWERS.join(', ')}` }
    }
    const result = answerNow(await read($, card), String(input.id ?? ''), input.answer as CardItem['answer'], Date.now(), input.note)
    if ('error' in result) return { deny: result.error }
    await $.state.set({ plugin: 'review-card', key: 'items' }, result.state, { lasts: 'transcript' })
    return { result: `answered ${result.item.id} ${result.item.answer}` }
  })

  on('tool.run', { tool: 'mcp__review-card__card_list' }, async ($, e) => {
    const { status } = e as unknown as { status?: CardItem['status'] }
    return { result: JSON.stringify(list(await read($, card), status)) }
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const state = await read($, card)
    // The band stays once the session has any item; with none open it is just the heading and History.
    if (state.items.length === 0 || e.props.hasSurvey) return next(e)
    const first = focused(state)
    const multiple = list(state, 'open').length > 1
    const ui = $.ui.resolve(e)
    const { Box, Button, Text } = ui

    const minimised = isMinimised(state)
    const hist = await read($, historyAtom)

    // Setters: the engine wants a literal key at each state write, so one small helper per key.
    const setCard = (s: CardState) => $.state.set({ plugin: 'review-card', key: 'items' }, s, { lasts: 'transcript' })
    const setHistory = (v: HistoryView) => $.state.set({ plugin: 'review-card', key: 'history' }, v)
    const setCopied = (mark: CopiedMark | null) => $.state.set({ plugin: 'review-card', key: 'copied' }, mark)

    const view: View = {
      copied: await read($, copiedAtom),
      ui,
      copyCommand: async (item, cmd, surface) => {
        await $.ui.copy({ text: cmd, surface: surface as never })
        const token = Date.now()
        await setCopied({ id: item.id, command: cmd, token })
        $.clock.after(COPIED_MS, async () => {
          const now = await read($, copiedAtom)
          // Only clear our own mark; a later press has a newer token.
          if (now?.id === item.id && now.command === cmd && now.token === token) await setCopied(null)
        })
      },
    }

    // Put a request in the box for the person to edit or send; keep what they already typed.
    const fillRequest = async (request: string) => {
      const { text } = await $.prompt.read()
      const lead = text === '' || /\s$/.test(text) ? '' : ' '
      await $.prompt.fill({ text: `${lead}${request} `, mode: 'append' })
    }

    const press = async () => {
      if (!first) return
      const result = answer(await read($, card), first.id, Date.now())
      // answer() targets the id rendered here, which is the focused item.
      if ('error' in result) return
      await setCard(result.state)
      if (first.type === 'decision' && first.blocking) {
        await $.prompt.submit({ text: `yes ${first.id}`, consent: `Pressed Yes on ${first.id}` })
      }
    }
    const move = (dir: 1 | -1) => async () => setCard(step(await read($, card), dir))
    const toggle = async () => setCard(toggleMinimised(await read($, card)))
    const expand = async () => {
      if (first) await fillRequest(`expand ${first.id}`)
    }
    const toggleHistory = async () => setHistory({ open: !hist.open })
    const openHistoryItem = (id: string) => async () => setHistory({ open: true, itemId: id })
    const backToList = async () => setHistory({ open: true })
    const doReopen = (id: string) => async () => {
      const result = reopen(await read($, card), id, Date.now())
      if ('error' in result) return
      await setCard(result.state)
      await setHistory({ open: false })
      await fillRequest(`reopen ${id}`)
    }

    const shown = hist.open ? state.items.find(i => i.id === hist.itemId && i.status === 'done') : undefined

    return (
      <Box flexDirection="column">
        <Box justifyContent="space-between" gap="sm">
          <Text>{shown ? historyLine(shown) : (collapsedLine(state) ?? '0 open')}</Text>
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
        {hist.open ? historyView(view, state, shown, openHistoryItem) : first && !minimised && expandedRows(view, first, press)}
      </Box>
    )
  })

  on('prompt.submit', async ($, e, next) => {
    usedCard = false
    const current = await read($, card)
    const { state, line } = takeAnswers(current)
    const focus = focusLine(current)
    const added = [line, focus].filter((l): l is string => l !== null)
    if (added.length === 0) return next(e)
    if (line !== null) await $.state.set({ plugin: 'review-card', key: 'items' }, state, { lasts: 'transcript' })
    return next({ ...e, context: [...(e.context ?? []), ...added] })
  })
}
