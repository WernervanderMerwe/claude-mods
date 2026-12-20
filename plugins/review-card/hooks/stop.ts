export const MAX_LINES = 5

const CARD_TOOLS = new Set([
  'mcp__review-card__card_post',
  'mcp__review-card__card_update',
  'mcp__review-card__card_answer',
  'mcp__ccd_turn__wrap_up',
])

// A parsed transcript JSONL row: `{ type, message: { content } }`.
export type TranscriptRow = { type?: string; message?: { content?: unknown } }

type Block = { type?: string; name?: string }
const blocks = (row: TranscriptRow): Block[] => (Array.isArray(row.message?.content) ? (row.message!.content as Block[]) : [])

// A real prompt: a user row whose content is text, or has any block that is not a tool_result.
const isPrompt = (row: TranscriptRow) =>
  row.type === 'user' && (typeof row.message?.content === 'string' || blocks(row).some(b => b.type !== 'tool_result'))

// Did this turn (after the last real user prompt) write to the card? Read-only card_list does not count.
export function usedCardThisTurn(rows: TranscriptRow[]): boolean {
  let start = 0
  for (let i = rows.length - 1; i >= 0; i--) {
    if (isPrompt(rows[i]!)) {
      start = i + 1
      break
    }
  }
  return rows.slice(start).some(r => r.type === 'assistant' && blocks(r).some(b => b.type === 'tool_use' && CARD_TOOLS.has(b.name ?? '')))
}

// Parse a JSONL transcript, skipping lines that are not JSON.
export function parseTranscript(text: string): TranscriptRow[] {
  const rows: TranscriptRow[] = []
  for (const line of text.split('\n')) {
    if (line.trim() === '') continue
    try {
      rows.push(JSON.parse(line))
    } catch {
      // a torn line is not a row
    }
  }
  return rows
}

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
    reason: `Reply is ${n} lines and nothing went to the review card. Move what the person must decide, do or know to the card (card_post / card_update), then reply in at most ${MAX_LINES} lines.`,
  }
}
