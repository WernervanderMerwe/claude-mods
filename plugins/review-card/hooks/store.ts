import type { CardItem, CardItemType, CardState } from '../types'

export type PostInput = {
  type: CardItemType
  title: string
  body: string
  commands?: string[]
  blocking?: boolean
}

export const MAX_BODY_LINES = 10

export const emptyState = (): CardState => ({ items: [], nextId: 1, unread: [] })

// State persisted by an earlier version has no `unread`.
const unreadOf = (state: CardState): string[] => state.unread ?? []

const ANSWERS = { decision: 'yes', instruction: 'done', fyi: 'ack', warning: 'ack' } as const
const LABELS = { yes: 'Yes', done: 'Done', ack: 'Ack' } as const

export const answerFor = (type: CardItemType): NonNullable<CardItem['answer']> => ANSWERS[type]
export const answerLabel = (type: CardItemType): string => LABELS[answerFor(type)]

export function answer(
  state: CardState,
  id: string,
  now: number,
): { state: CardState; item: CardItem } | { error: string } {
  const found = state.items.find(i => i.id === id)
  if (!found) return { error: `unknown item ${id}` }
  if (found.status !== 'open') return { error: `${id} is not open` }
  const word = answerFor(found.type)
  const item: CardItem = { ...found, status: 'done', answer: word, answeredAt: now }
  return {
    state: {
      ...state,
      items: state.items.map(i => (i.id === id ? item : i)),
      unread: [...unreadOf(state), `${id} ${word}`],
    },
    item,
  }
}

export function takeAnswers(state: CardState): { state: CardState; line: string | null } {
  const unread = unreadOf(state)
  const line = unread.length ? `Review card answers since last turn: ${unread.join(', ')}` : null
  return { state: { ...state, unread: [] }, line }
}

export function post(
  state: CardState,
  input: PostInput,
  now: number,
): { state: CardState; item: CardItem } | { error: string } {
  const title = input.title.trim()
  if (!title) return { error: 'title is required' }
  if (/[\r\n]/.test(title)) return { error: 'title must be one line' }
  const body = input.body.trim()
  if (body.split('\n').length > MAX_BODY_LINES) return { error: `body is over ${MAX_BODY_LINES} lines` }
  if (input.commands && input.type !== 'instruction') return { error: 'commands are only for instruction items' }

  const item: CardItem = {
    id: `ac${state.nextId}`,
    type: input.type,
    title,
    body,
    ...(input.commands ? { commands: input.commands } : {}),
    blocking: input.blocking ?? false,
    status: 'open',
    createdAt: now,
  }
  // A new item expands the card again: the rebuilt state carries no `minimised`.
  return { state: { items: [...state.items, item], nextId: state.nextId + 1, unread: unreadOf(state) }, item }
}

// Rewrite an item in place, focus it and expand the card so the new text shows.
export function update(
  state: CardState,
  id: string,
  patch: { title?: string; body?: string },
): { state: CardState; item: CardItem } | { error: string } {
  const found = state.items.find(i => i.id === id)
  if (!found) return { error: `unknown item ${id}` }
  if (patch.title === undefined && patch.body === undefined) return { error: 'nothing to change' }
  const title = patch.title === undefined ? found.title : patch.title.trim()
  if (!title) return { error: 'title is required' }
  if (/[\r\n]/.test(title)) return { error: 'title must be one line' }
  const body = patch.body === undefined ? found.body : patch.body.trim()
  if (body.split('\n').length > MAX_BODY_LINES) return { error: `body is over ${MAX_BODY_LINES} lines` }
  const item: CardItem = { ...found, title, body }
  const { minimised: _m, ...rest } = state
  return { state: { ...rest, items: state.items.map(i => (i.id === id ? item : i)), focusId: id }, item }
}

// Absent means expanded, so state stored by earlier versions still works.
export const isMinimised = (state: CardState): boolean => state.minimised === true

export const toggleMinimised = (state: CardState): CardState => ({ ...state, minimised: !isMinimised(state) })

// Open items: warnings first, then oldest first. Other statuses keep posting order.
export function list(state: CardState, status?: CardItem['status']): CardItem[] {
  const items = status ? state.items.filter(i => i.status === status) : [...state.items]
  if (status !== 'open') return items
  const rank = (i: CardItem) => (i.type === 'warning' ? 0 : 1)
  return items.sort((a, b) => rank(a) - rank(b) || a.createdAt - b.createdAt)
}

// The item the card shows: the deferred-to one, else the first open item.
// Pinned: while a warning is open, only warnings can hold focus.
function candidates(state: CardState): CardItem[] {
  const open = list(state, 'open')
  const warnings = open.filter(i => i.type === 'warning')
  return warnings.length ? warnings : open
}

export function focused(state: CardState): CardItem | undefined {
  const open = candidates(state)
  return open.find(i => i.id === state.focusId) ?? open[0]
}

// Move focus to the next/previous open item, wrapping. Ordering itself never changes.
export function step(state: CardState, dir: 1 | -1): CardState {
  const open = candidates(state)
  if (open.length < 2) return state
  const at = open.findIndex(i => i.id === focused(state)?.id)
  const next = open[(at + dir + open.length) % open.length]!
  return { ...state, focusId: next.id }
}

// Context for every typed prompt while the card is open and expanded, so a bare question is
// read as being about the shown item. Null when minimised or nothing is open.
export function focusLine(state: CardState): string | null {
  if (isMinimised(state)) return null
  const item = focused(state)
  if (!item) return null
  return `Review card open on ${item.id} (${item.type}): ${item.title}. A question without an id is about this item.`
}

export function collapsedLine(state: CardState): string | null {
  const open = list(state, 'open')
  const item = focused(state)
  if (!item) return null
  return `${open.indexOf(item) + 1}/${open.length} open · ${item.id}: ${item.title}`
}
