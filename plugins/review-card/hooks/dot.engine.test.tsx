import { expect, test } from 'claude-code/testing'

const item = (id: string, type: string, status = 'open') => ({
  id, type, title: `${type} item`, body: '', blocking: false, status, createdAt: 1,
})

const BAND = {
  plugin: 'review-card',
  component: 'AbovePrompt',
  surface: 'desktop',
  props: { hasSurvey: false, isCollapsed: false, isWorking: false },
} as const

// In-memory card plus a recorder for the sidebar calls; `refuse` makes every call reject.
const world = (on: any, items: object[], refuse = false, history: object = { open: false }) => {
  const box = { stored: { items, nextId: 9, unread: [] } as any, calls: [] as any[] }
  on('state.get', (_$: unknown, e: any) => ({ value: { value: e.key === 'history' ? history : box.stored, version: 1 } }))
  on('state.set', (_$: unknown, e: any) => {
    if (e.key === 'items') box.stored = e.value
    return { value: undefined }
  })
  on('mcp.call', (_$: unknown, e: any) => {
    box.calls.push({ server: e.server, tool: e.tool, args: e.args })
    return refuse ? { deny: 'no such server' } : { value: { content: [], isError: false } }
  })
  on('turn.complete', () => ({ text: '' }))
  on('prompt.submit', (_$: unknown, e: any) => ({ text: e.text }))
  return box
}

const turnEnd = ($: any, extra = {}) =>
  $.turn.complete({ answer: 'ok', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer', ...extra })

const press = async ($: any, key: string) => {
  const ui = await $.ui.mount(BAND)
  await ui.press({ key })
  await ui.unmount()
}

const unread = { server: 'ccd_sidebar', tool: 'set_unread', args: { session_id: 'self', unread: true } }
const completed = { server: 'ccd_sidebar', tool: 'mark_completed', args: { session_id: 'self' } }

test('a turn ending with open items sets the session unread', async ($, on) => {
  const box = world(on, [item('ac1', 'fyi')])
  await turnEnd($)
  expect(box.calls).toEqual([unread])
})

test('a turn ending with nothing open leaves the dot alone', async ($, on) => {
  const box = world(on, [item('ac1', 'fyi', 'done')])
  await turnEnd($)
  expect(box.calls).toEqual([])
})

test('a subagent turn leaves the dot alone', async ($, on) => {
  const box = world(on, [item('ac1', 'fyi')])
  await turnEnd($, { agentId: 'a1' })
  expect(box.calls).toEqual([])
})

test('a refused sidebar call does not break the turn end', async ($, on) => {
  world(on, [item('ac1', 'fyi')], true)
  expect(((await turnEnd($)) as any).text).toBe('')
})

test('the last Ack marks the session completed', async ($, on) => {
  const box = world(on, [item('ac1', 'fyi')])
  await press($, 'ac1')
  expect(box.calls).toEqual([completed])
})

test('an Ack with items left makes no call', async ($, on) => {
  const box = world(on, [item('ac1', 'fyi'), item('ac2', 'fyi')])
  await press($, 'ac1')
  expect(box.stored.items[0].status).toBe('done')
  expect(box.calls).toEqual([])
})

test('Yes on the last decision makes no call', async ($, on) => {
  const box = world(on, [item('ac1', 'decision')])
  await press($, 'ac1')
  expect(box.calls).toEqual([])
})

test('a rejecting mcp.call leaves the press working', async ($, on) => {
  const box = world(on, [item('ac1', 'fyi')], true)
  await press($, 'ac1')
  expect(box.calls).toEqual([completed])
  expect(box.stored.items[0]).toMatchObject({ status: 'done', answer: 'ack' })
})

test('Reopen sets the session unread', async ($, on) => {
  const box = world(on, [item('ac1', 'fyi', 'done')], false, { open: true, itemId: 'ac1' })
  await press($, 'reopen-ac1')
  expect(box.calls).toEqual([unread])
})
