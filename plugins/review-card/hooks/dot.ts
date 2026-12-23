import type { CardItemType, CardState } from '../types'
import { list } from './store'

// The desktop app's sidebar dot follows the card. These are the calls to its `ccd_sidebar` server.
export type DotCall =
  | { tool: 'set_unread'; args: { session_id: 'self'; unread: true } }
  | { tool: 'mark_completed'; args: { session_id: 'self' } }

export type DotEvent = { on: 'turnEnd' } | { on: 'answer'; type: CardItemType } | { on: 'reopen' }

const unread: DotCall = { tool: 'set_unread', args: { session_id: 'self', unread: true } }

// `state` is the card after the event. Null means leave the dot to the app.
export function dotFor(event: DotEvent, state: CardState): DotCall | null {
  if (event.on === 'reopen') return unread
  const anyOpen = list(state, 'open').length > 0
  if (event.on === 'turnEnd') return anyOpen ? unread : null
  // Yes on a decision starts a turn, and mark_completed is refused while one runs.
  if (anyOpen || event.type === 'decision') return null
  return { tool: 'mark_completed', args: { session_id: 'self' } }
}
