import { atom, read } from 'claude-code'
import type { Register } from 'claude-code'

import { dotFor } from './dot'
import { emptyState, focusLine, mirrorTurn, takeAnswers } from './store'
import { parseTranscript, shouldBlock, usedCardThisTurn } from './stop'
import { registerTools } from './tools'
import { registerView } from './view'

// The engine's state scan only reads atoms made in the same file, so each hooks file declares the ones it uses.
const card = atom({ plugin: 'review-card', key: 'items' } as const, emptyState())

// The wrap_up event carries no transcript path, so a flag tracks "Claude wrote card items this turn":
// set once a main-loop card_post/card_update succeeds, cleared by a prompt that starts a turn and after each wrap_up.
// A stale flag can only hide a turn update, never a decision.
let cardWritten = false

export const register: Register = on => {
  registerTools(on)
  registerView(on)

  // Long reply and no card write this turn: block the stop once (stop_hook_active ends the loop).
  // The turn's tool calls come from the transcript JSONL; a failed read allows the stop.
  on('classic.Stop', async ($, e, next) => {
    let used = true
    try {
      used = usedCardThisTurn(parseTranscript(await $.fs.read(e.transcript_path)))
    } catch {
      // never block on an error
    }
    const d = shouldBlock({ text: e.last_assistant_message, usedCard: used, stopHookActive: e.stop_hook_active })
    return d.block ? { ...(await next(e)), block: d.reason } : next(e)
  })

  for (const tool of ['mcp__review-card__card_post', 'mcp__review-card__card_update']) {
    on('tool.call', { tool }, async ($, e, next) => {
      const r = await next(e)
      // A subagent's write says nothing about the main turn; a refused call wrote nothing.
      if (e.agentId === undefined && r.deny === undefined && !r.isError) cardWritten = true
      return r
    })
  }

  // Mirror a turn's recap and ask onto the card. Never blocks or changes the wrap_up result.
  // No lock exists: the read is the last await before the write, so a card_post or button press can
  // only slip in between the read and the set if the engine interleaves them there.
  on('tool.call', { tool: 'mcp__ccd_turn__wrap_up' }, async ($, e, next) => {
    const r = await next(e)
    try {
      const { ask, recap } = e as unknown as { ask?: string; recap?: string }
      const input = { ask, recap, cardWritten }
      cardWritten = false
      const state = mirrorTurn(await read($, card), input, Date.now())
      await $.state.set({ plugin: 'review-card', key: 'items' }, state, { lasts: 'transcript' })
    } catch {
      // a failed mirror must not touch the tool result
    }
    return r
  })

  // A main-loop turn that ends with items still open leaves the sidebar dot on. A Stop blocked above
  // does not end the turn, so it never gets here.
  on('turn.complete', async ($, e, next) => {
    const r = await next(e)
    if (e.agentId !== undefined) return r
    try {
      const call = dotFor({ on: 'turnEnd' }, await read($, card))
      // Not awaited, and every failure swallowed: a terminal session has no ccd_sidebar server.
      if (call) void $.mcp.call('ccd_sidebar', call.tool, call.args).catch(() => {})
    } catch {
      // the dot must never break a turn
    }
    return r
  })

  on('prompt.submit', async ($, e, next) => {
    // A prompt typed into a running turn carries its turnId and starts no new turn.
    if (e.turnId === undefined) cardWritten = false
    const current = await read($, card)
    const { state, line } = takeAnswers(current)
    const focus = focusLine(current)
    const added = [line, focus].filter((l): l is string => l !== null)
    if (added.length === 0) return next(e)
    if (line !== null) await $.state.set({ plugin: 'review-card', key: 'items' }, state, { lasts: 'transcript' })
    return next({ ...e, context: [...(e.context ?? []), ...added] })
  })
}
