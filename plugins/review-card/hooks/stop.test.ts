import { expect, test } from 'vitest'
import { shouldBlock } from './stop'

const lines = (n: number) => Array.from({ length: n }, (_, i) => `line ${i + 1}`).join('\n')

test('a short reply is allowed', () => {
  expect(shouldBlock({ text: lines(5), usedCard: false, stopHookActive: false })).toEqual({ block: false })
})

test('a long reply with no card call is blocked with the line count', () => {
  expect(shouldBlock({ text: lines(8), usedCard: false, stopHookActive: false })).toEqual({
    block: true,
    reason:
      'Reply is 8 lines and nothing went to the review card. Move what Werner must decide, do or know to the card (card_post / card_update), then reply in at most 5 lines.',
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
