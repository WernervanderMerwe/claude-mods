import { atom, read } from 'claude-code'
import type { Hook, Register } from 'claude-code'

import type { CardItem, CardState, CopiedMark, HistoryView } from '../types'
import { dotFor, type DotCall } from './dot'
import { linkParts } from './links'
import {
  answer, answerLabel, collapsedLine, emptyState, focused, heading, history, historyLine, isMinimised, list, reopen, step, toggleMinimised,
} from './store'

const COPIED_MS = 10_000

// `/name` or `/plugin:name` as the whole first word; a path like `/usr/bin/x` is not one.
const SLASH_COMMAND = /^\/[^\s/:]+(?::[^\s/:]+)?(?=\s|$)/

// The engine's state scan only reads atoms made in the same file, so each hooks file declares the ones it uses.
const card = atom({ plugin: 'review-card', key: 'items' } as const, emptyState())

// The Copy flash is its own atom so it never lands in the persisted card.
// Keyed by item id + command text so a rewrite drops the mark; the token restarts the 10s on a re-press.
const copiedAtom = atom({ plugin: 'review-card', key: 'copied' } as const, null as CopiedMark | null)

// History view is UI state only: not persisted with the transcript.
const historyAtom = atom({ plugin: 'review-card', key: 'history' } as const, { open: false } as HistoryView)

// The engine forbids passing `$` around, so these small view functions get what they need through
// `View`: the Copy mark, the resolved components and the Copy/Insert handlers built where `$` is in scope.
type Parts = ReturnType<Parameters<Hook<'ui.render'>>[0]['ui']['resolve']>
type View = {
  copied: CopiedMark | null
  ui: Parts
  copyCommand: (item: CardItem, cmd: string, surface: unknown) => Promise<void>
  insertCommand: (cmd: string) => Promise<void>
}

// A body line with its URLs drawn as links.
const linked = ({ ui: { Link } }: View, line: string) =>
  linkParts(line).map((p, idx) => (typeof p === 'string' ? p : <Link key={`link-${idx}`} href={p.href} label={p.label} />))

// One row per command; `trailing` is the answer button, drawn at the right end of the last row.
function commandRows({ copied, ui: { Box, Button, Text }, copyCommand, insertCommand }: View, item: CardItem, trailing?: JSX.Element) {
  return item.commands?.map((cmd, idx, all) => {
    const isCopied = copied?.id === item.id && copied.command === cmd
    // A slash command is for the prompt box, not a shell, so it is inserted rather than copied.
    const action = SLASH_COMMAND.test(cmd) ? (
      <Button key={`insert-${idx}`} label="Insert" onPress={() => insertCommand(cmd)} />
    ) : (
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
            {action}
            {trailing}
          </Box>
        ) : (
          action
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
            <Text>{linked(view, l)}</Text>
            {answerButton}
          </Box>
        ) : (
          <Text key={`line-${idx}`}>{linked(view, l)}</Text>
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
        {shown.body !== '' && shown.body.split('\n').map((l, idx) => <Text key={`hline-${idx}`}>{linked(view, l)}</Text>)}
        {commandRows(view, shown)}
      </Box>
    )
  }
  return (
    <Box flexDirection="column">
      {history(state).map(i => (
        <Button key={`hist-${i.id}`} label={heading(i)} onPress={open(i.id)} />
      ))}
    </Box>
  )
}

// The band above the prompt: heading row with its buttons, then the expanded card or the History view.
export const registerView: Register = on => {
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
    // The sidebar dot (see dot.ts). Not awaited, and every failure swallowed: a press must not wait on it.
    const setDot = (call: DotCall | null) => {
      if (call) void $.mcp.call('ccd_sidebar', call.tool, call.args).catch(() => {})
    }

    // Put a request in the box for the person to edit or send; keep what they already typed.
    const fillRequest = async (request: string) => {
      const { text } = await $.prompt.read()
      const lead = text === '' || /\s$/.test(text) ? '' : ' '
      await $.prompt.fill({ text: `${lead}${request} `, mode: 'append' })
    }

    // A slash command only works at the start of the box, so it goes in front of the typed text and
    // replaces a command already there (the same one with its arguments, else just the command word).
    const insertCommand = async (cmd: string) => {
      const typed = (await $.prompt.read()).text.trimStart()
      const same = typed === cmd || typed.startsWith(`${cmd} `)
      const rest = same ? typed.slice(cmd.length) : typed.replace(SLASH_COMMAND, '')
      await $.prompt.fill({ text: `${cmd} ${rest.trimStart()}`, mode: 'replace' })
    }

    const view: View = {
      copied: await read($, copiedAtom),
      ui,
      insertCommand,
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

    const press = async () => {
      if (!first) return
      const result = answer(await read($, card), first.id, Date.now())
      // answer() targets the id rendered here, which is the focused item.
      if ('error' in result) return
      await setCard(result.state)
      setDot(dotFor({ on: 'answer', type: first.type }, result.state))
      // Yes on any decision reaches Claude at once; Ack and Done wait for the next prompt.
      if (first.type === 'decision') {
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
    // Claude hears of the reopen through the unread line reopen() adds.
    const doReopen = (id: string) => async () => {
      const result = reopen(await read($, card), id)
      if ('error' in result) return
      await setCard(result.state)
      setDot(dotFor({ on: 'reopen' }, result.state))
      await setHistory({ open: false })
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
}
