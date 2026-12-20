import { expect, test } from 'claude-code/testing'
import { shouldBlock, usedCardThisTurn } from './stop'

const prompt = { type: 'user', message: { content: 'go' } }
const calls = (...tools: string[]) => ({ type: 'assistant', message: { content: tools.map(name => ({ type: 'tool_use', name })) } })
const toolResult = { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'x', content: 'ok' }] } }

test('card_post after the prompt counts as using the card', () => {
  expect(usedCardThisTurn([prompt, calls('mcp__review-card__card_post')])).toBe(true)
})

test('only card_list does not count', () => {
  expect(usedCardThisTurn([prompt, calls('mcp__review-card__card_list', 'Read')])).toBe(false)
})

test('card_post before the last prompt does not count', () => {
  expect(usedCardThisTurn([prompt, calls('mcp__review-card__card_post'), prompt, calls('Read')])).toBe(false)
})

test('wrap_up, card_update and card_answer count', () => {
  for (const t of ['mcp__ccd_turn__wrap_up', 'mcp__review-card__card_update', 'mcp__review-card__card_answer']) {
    expect(usedCardThisTurn([prompt, calls(t)])).toBe(true)
  }
})

test('tool_result-only user rows are not the prompt boundary', () => {
  expect(usedCardThisTurn([prompt, calls('mcp__review-card__card_post'), toolResult, calls('Read'), toolResult])).toBe(true)
})

const lines = (n: number) => Array.from({ length: n }, (_, i) => `line ${i + 1}`).join('\n')

test('a short reply is allowed', () => {
  expect(shouldBlock({ text: lines(5), usedCard: false, stopHookActive: false })).toEqual({ block: false })
})

test('a long reply with no card call is blocked with the line count', () => {
  expect(shouldBlock({ text: lines(8), usedCard: false, stopHookActive: false })).toEqual({
    block: true,
    reason:
      'Reply is 8 lines and nothing went to the review card. Move what the person must decide, do or know to the card (card_post / card_update), then reply in at most 5 lines.',
  })
})

test('a long reply is allowed when the turn used the card', () => {
  expect(shouldBlock({ text: lines(8), usedCard: true, stopHookActive: false })).toEqual({ block: false })
})

test('lines inside a code fence do not count', () => {
  const text = `Run this:\n\`\`\`bash\n${lines(20)}\n\`\`\`\nDone.`
  expect(shouldBlock({ text, usedCard: false, stopHookActive: false })).toEqual({ block: false })
})

test('blank lines do not count and a fence left open swallows the rest', () => {
  expect(shouldBlock({ text: `${lines(5)}\n\n\n`, usedCard: false, stopHookActive: false })).toEqual({ block: false })
  expect(shouldBlock({ text: `a\n\`\`\`\n${lines(9)}`, usedCard: false, stopHookActive: false })).toEqual({ block: false })
})

test('never blocks twice: an active stop hook allows', () => {
  expect(shouldBlock({ text: lines(8), usedCard: false, stopHookActive: true })).toEqual({ block: false })
})

test('missing text is allowed', () => {
  expect(shouldBlock({ text: undefined, usedCard: false, stopHookActive: false })).toEqual({ block: false })
})
