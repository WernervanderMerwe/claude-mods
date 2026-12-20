const MAX_LINES = 5

export type StopDecision = { block: false } | { block: true; reason: string }

// Lines that count toward the reply length: non-blank, outside ``` fences (paste blocks are exempt).
function countLines(text: string): number {
  let fenced = false
  let n = 0
  for (const line of text.split('\n')) {
    if (line.trimStart().startsWith('```')) {
      fenced = !fenced
      continue
    }
    if (!fenced && line.trim() !== '') n++
  }
  return n
}

export function shouldBlock(input: { text?: string; usedCard: boolean; stopHookActive: boolean }): StopDecision {
  if (input.stopHookActive || input.usedCard || !input.text) return { block: false }
  const n = countLines(input.text)
  if (n <= MAX_LINES) return { block: false }
  return {
    block: true,
    reason: `Reply is ${n} lines and nothing went to the review card. Move what Werner must decide, do or know to the card (card_post / card_update), then reply in at most 5 lines.`,
  }
}
