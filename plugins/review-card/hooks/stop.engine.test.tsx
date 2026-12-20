import { expect, test } from 'claude-code/testing'

const long = Array.from({ length: 8 }, (_, i) => `line ${i + 1}`).join('\n')

const prompt = { type: 'user', message: { content: 'go' } }
const call = (name: string) => ({ type: 'assistant', message: { content: [{ type: 'tool_use', name }] } })
const jsonl = (...rows: object[]) => rows.map(r => JSON.stringify(r)).join('\n')

// The transcript the Stop hook reads is served through the fs.read hook.
const stop = ($: any, on: any, transcript: string | Error, extra = {}) => {
  on('fs.read', () => {
    if (transcript instanceof Error) throw transcript
    return { value: transcript }
  })
  on('classic.Stop', () => ({}))
  return $.classic.Stop({ last_assistant_message: long, stop_hook_active: false, transcript_path: '/t.jsonl', ...extra })
}

test('a long reply with no card call is blocked at Stop', async ($, on) => {
  const r: any = await stop($, on, jsonl(prompt, call('Read')))
  expect(r.block).toMatch(/^Reply is 8 lines and nothing went to the review card/)
})

test('only a read-only card_list in the turn is still blocked', async ($, on) => {
  const r: any = await stop($, on, jsonl(prompt, call('mcp__review-card__card_list')))
  expect(r.block).toMatch(/^Reply is 8 lines/)
})

test('an active stop hook never blocks', async ($, on) => {
  expect(((await stop($, on, jsonl(prompt), { stop_hook_active: true })) as any).block).toBeUndefined()
})

test('a card call in the turn lets the long reply through', async ($, on) => {
  const r: any = await stop($, on, jsonl(prompt, call('mcp__review-card__card_post')))
  expect(r.block).toBeUndefined()
})

test('an unreadable transcript allows the stop', async ($, on) => {
  const r: any = await stop($, on, new Error('no such file'))
  expect(r.block).toBeUndefined()
})
