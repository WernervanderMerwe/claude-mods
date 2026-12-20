import { expect, test } from 'claude-code/testing'

const long = Array.from({ length: 8 }, (_, i) => `line ${i + 1}`).join('\n')
const stop = ($: any, on: any, extra = {}) => {
  on('classic.Stop', () => ({}))
  return $.classic.Stop({ last_assistant_message: long, stop_hook_active: false, ...extra })
}

test('a long reply with no card call is blocked at Stop', async ($, on) => {
  const r: any = await stop($, on)
  expect(r.block).toMatch(/^Reply is 8 lines and nothing went to the review card/)
})

test('an active stop hook never blocks', async ($, on) => {
  expect(((await stop($, on, { stop_hook_active: true })) as any).block).toBeUndefined()
})

test('a card call in the turn lets the long reply through', async ($, on) => {
  on('tool.call', () => ({ result: {} }))
  on('classic.Stop', () => ({}))
  await $.tool.call({ tool: 'mcp__review-card__card_post', type: 'fyi', title: 't', body: 'b' } as any)
  expect(((await $.classic.Stop({ last_assistant_message: long, stop_hook_active: false })) as any).block).toBeUndefined()
})
