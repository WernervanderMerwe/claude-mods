import type { CardItem, CardItemType, CardState } from '../types'

export type PostInput = {
  type: CardItemType
  title: string
  body: string
  commands?: string[]
  blocking?: boolean
  last?: boolean
}

export const MAX_BODY_LINES = 10
const COMMANDS_ERROR = 'commands are only for instruction items'

export const emptyState = (): CardState => ({ items: [], nextId: 1, unread: [] })

// State persisted by an earlier version has no `unread`.
const unreadOf = (state: CardState): string[] => state.unread ?? []

// One row per item type: the answer word, its button label and the heading tag.
const TYPE_INFO = {
  decision: { answer: 'yes', label: 'Yes', tag: 'D' },
  instruction: { answer: 'done', label: 'Done', tag: 'I' },
  fyi: { answer: 'ack', label: 'Ack', tag: 'FYI' },
  warning: { answer: 'ack', label: 'Ack', tag: 'W' },
} as const satisfies Record<CardItemType, { answer: NonNullable<CardItem['answer']>; label: string; tag: string }>

// Derived from TYPE_INFO so the tool schemas never restate the types.
export const CARD_TYPES = Object.keys(TYPE_INFO) as CardItemType[]
export const ANSWER_WORDS = [...new Set(Object.values(TYPE_INFO).map(t => t.answer))] as NonNullable<CardItem['answer']>[]

export const typeTag =(type: CardItemType): string => TYPE_INFO[type].tag

export const answerFor = (type: CardItemType): NonNullable<CardItem['answer']> => TYPE_INFO[type].answer
export const answerLabel = (type: CardItemType): string => TYPE_INFO[type].label

type Answered = { state: CardState; item: CardItem } | { error: string }

// Close an open item. `word` and `note` default to the type's answer word and none; `unread` says
// whether Claude still has to be told (a button press) or already knows (card_answer).
function close(state: CardState, id: string, now: number, word?: CardItem['answer'], note?: string, tell = true): Answered {
  const found = state.items.find(i => i.id === id)
  if (!found) return { error: `unknown item ${id}` }
  if (found.status !== 'open') return { error: `${id} is not open` }
  const given = word ?? answerFor(found.type)
  const item: CardItem = { ...found, status: 'done', answer: given, answeredAt: now, ...(note ? { note } : {}) }
  return {
    state: {
      ...state,
      ...(state.focusId === id ? { focusForced: false } : {}),
      items: state.items.map(i => (i.id === id ? item : i)),
      unread: tell ? [...unreadOf(state), `${id} ${given}`] : unreadOf(state),
    },
    item,
  }
}

export const answer = (state: CardState, id: string, now: number): Answered => close(state, id, now)

// The person answered in chat: same close as the button, but Claude already knows, so nothing goes to unread.
export const answerNow = (state: CardState, id: string, word: CardItem['answer'] | undefined, now: number, note?: string): Answered =>
  close(state, id, now, word, note, false)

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
  const text = cleanText(input.title, input.body)
  if ('error' in text) return text
  const { title, body } = text
  if (input.commands && input.type !== 'instruction') return { error: COMMANDS_ERROR }

  const item: CardItem = {
    id: `ac${state.nextId}`,
    type: input.type,
    title,
    body,
    ...(input.commands ? { commands: input.commands } : {}),
    blocking: input.blocking ?? false,
    ...(input.last ? { last: true as const } : {}),
    status: 'open',
    createdAt: now,
  }
  // A new item expands the card again (no `minimised`) but keeps the focus, except off a `last`
  // item, which must not stay in front of it. A new warning shows first, so it ends any forced
  // focus set before it.
  const shown = focused(state)
  const offLast = !input.last && shown?.last === true && shown.type !== 'warning'
  const { minimised: _m, ...rest } = state
  const next: CardState = {
    ...rest,
    items: [...state.items, item],
    nextId: state.nextId + 1,
    unread: unreadOf(state),
    ...(offLast ? { focusId: item.id } : {}),
    ...(input.type === 'warning' ? { focusForced: false } : {}),
  }
  return { state: next, item }
}

// Titles that differ only in case, outer space or trailing punctuation name the same item.
const titleKey = (title: string): string => title.trim().replace(/[\s.,;:!?…]+$/, '').toLowerCase()

const openByTitle = (state: CardState, type: CardItemType, title: string): CardItem | undefined =>
  state.items.find(i => i.status === 'open' && i.type === type && titleKey(i.title) === titleKey(title))

// Posting an open item's title again, with the same type, rewrites that item and hands back the old one.
// It counts as a new post for everything else, focus included. The turn update item is left out: the next
// recap would overwrite the text.
export function postOrUpdate(
  state: CardState,
  input: PostInput,
  now: number,
): { state: CardState; item: CardItem; replaced?: CardItem } | { error: string } {
  const same = openByTitle(state, input.type, input.title)
  if (!same || same.turnUpdate) return post(state, input, now)
  const posted = post(state, { ...input, last: input.last ?? same.last, blocking: input.blocking ?? same.blocking }, now)
  if ('error' in posted) return posted
  const item: CardItem = { ...posted.item, id: same.id, createdAt: same.createdAt }
  return {
    state: {
      ...posted.state,
      items: state.items.map(i => (i.id === same.id ? item : i)),
      nextId: state.nextId,
      ...(posted.state.focusId === posted.item.id ? { focusId: same.id } : {}),
    },
    item,
    replaced: same,
  }
}

// A wrap_up with an `ask` keeps an open decision titled with it. Its body follows the recap only while
// it is still the mirror's own (`mirrored`), so a card_post or card_update body is never overwritten. Without
// an ask, and when Claude wrote no card items this turn (`cardWritten`), it keeps one open "Turn update"
// fyi (rewritten in place, bumped to fresh). Otherwise the turn update would repeat the items or the
// decision. A long recap is cut, not rejected.
export function mirrorTurn(
  state: CardState,
  input: { ask?: string; recap?: string; cardWritten?: boolean },
  now: number,
): CardState {
  const body = (input.recap ?? '').trimEnd().split('\n').slice(0, MAX_BODY_LINES).join('\n')
  const rewrite = (s: CardState, id: string): CardState => ({
    ...s,
    items: s.items.map(i => (i.id === id ? { ...i, body, createdAt: now } : i)),
  })
  const open = (s: CardState, match: (i: CardItem) => boolean) => s.items.find(i => i.status === 'open' && match(i))
  // The titles are non-empty single lines and the body is cut to the cap, so post cannot fail here.
  const add = (s: CardState, type: CardItemType, title: string): { state: CardState; id: string } => {
    const r = post(s, { type, title, body }, now) as { state: CardState; item: CardItem }
    return { state: r.state, id: r.item.id }
  }
  const flag = (s: CardState, id: string, mark: Pick<CardItem, 'turnUpdate' | 'mirrored'>): CardState => ({
    ...s,
    items: s.items.map(i => (i.id === id ? { ...i, ...mark } : i)),
  })
  let next = state

  const title = (input.ask ?? '').trim().split(/\r?\n/)[0]?.trim() ?? ''
  if (title) {
    const dec = openByTitle(next, 'decision', title)
    if (dec) {
      if (dec.mirrored) next = rewrite(next, dec.id)
    } else {
      const r = add(next, 'decision', title)
      next = flag(r.state, r.id, { mirrored: true })
    }
  } else if (!input.cardWritten) {
    const turn = open(next, i => !!i.turnUpdate)
    if (turn) next = rewrite(next, turn.id)
    else {
      const r = add(next, 'fyi', 'Turn update')
      next = flag(r.state, r.id, { turnUpdate: true })
    }
  }
  return next
}

// Rewrite an item in place, focus it and expand the card so the new text shows.
export function update(
  state: CardState,
  id: string,
  patch: { title?: string; body?: string; commands?: string[] },
): { state: CardState; item: CardItem } | { error: string } {
  const found = state.items.find(i => i.id === id)
  if (!found) return { error: `unknown item ${id}` }
  if (patch.title === undefined && patch.body === undefined && !patch.commands) return { error: 'nothing to change' }
  if (patch.commands && found.type !== 'instruction') return { error: COMMANDS_ERROR }
  const text = cleanText(patch.title ?? found.title, patch.body ?? found.body)
  if ('error' in text) return text
  // A body given here is Claude's own, so the wrap_up mirror stops refreshing it.
  const { mirrored: _r, ...own } = found
  const item: CardItem = { ...(patch.body === undefined ? found : own), ...text, ...(patch.commands ? { commands: patch.commands } : {}) }
  const { minimised: _m, ...rest } = state
  return {
    state: { ...rest, items: state.items.map(i => (i.id === id ? item : i)), focusId: id, focusForced: true },
    item,
  }
}

// Shared by post and update. Only trailing whitespace goes, so a first-line indent survives.
function cleanText(rawTitle: string, rawBody: string): { title: string; body: string } | { error: string } {
  const title = rawTitle.trim()
  if (!title) return { error: 'title is required' }
  if (/[\r\n]/.test(title)) return { error: 'title must be one line' }
  const body = rawBody.trimEnd()
  if (body.split('\n').length > MAX_BODY_LINES) return { error: `body is over ${MAX_BODY_LINES} lines` }
  return { title, body }
}

// Done items, newest answered first.
export const history = (state: CardState): CardItem[] =>
  state.items.filter(i => i.status === 'done').sort((a, b) => (b.answeredAt ?? 0) - (a.answeredAt ?? 0))

// Put a done item back in the open list under the same id, shown even while a warning is open.
export function reopen(
  state: CardState,
  id: string,
): { state: CardState; item: CardItem } | { error: string } {
  const found = state.items.find(i => i.id === id)
  if (!found) return { error: `unknown item ${id}` }
  if (found.status !== 'done') return { error: `${id} is not done` }
  const { answer: _a, answeredAt: _t, note: _n, ...rest } = found
  // Only one Turn update stays open: an old one comes back as a plain fyi when another is open.
  const otherTurn = state.items.some(i => i.id !== id && i.status === 'open' && i.turnUpdate)
  const { turnUpdate: _u, ...plain } = rest
  const item: CardItem = { ...(otherTurn ? plain : rest), status: 'open' }
  return {
    state: {
      ...state,
      items: state.items.map(i => (i.id === id ? item : i)),
      focusId: id,
      focusForced: true,
      // Claude hears of it on the next prompt through this unread line.
      unread: [...unreadOf(state), `${id} reopened`],
    },
    item,
  }
}

// Absent means expanded, so state stored by earlier versions still works.
export const isMinimised = (state: CardState): boolean => state.minimised === true

export const toggleMinimised = (state: CardState): CardState => ({ ...state, minimised: !isMinimised(state) })

// Open items: warnings first, then the rest, then `last` items; oldest first within each. Other statuses
// keep posting order.
export function list(state: CardState, status?: CardItem['status']): CardItem[] {
  const items = status ? state.items.filter(i => i.status === status) : [...state.items]
  if (status !== 'open') return items
  const rank = (i: CardItem) => (i.type === 'warning' ? 0 : i.last ? 2 : 1)
  return items.sort((a, b) => rank(a) - rank(b) || a.createdAt - b.createdAt)
}

// The item the card shows: the focused one, else the first open item.
// An open warning shows first until something moves the card on purpose (`focusForced`): the arrows,
// an update or a reopen. A new warning, or answering the item, ends that.
export function focused(state: CardState): CardItem | undefined {
  const open = list(state, 'open')
  const held = open.find(i => i.id === state.focusId)
  if (held && (state.focusForced || held.type === 'warning' || open[0]!.type !== 'warning')) return held
  return open[0]
}

// Move focus to the next/previous open item, wrapping. Reaches every open item, warnings included.
export function step(state: CardState, dir: 1 | -1): CardState {
  const open = list(state, 'open')
  if (open.length < 2) return state
  const at = open.findIndex(i => i.id === focused(state)?.id)
  const next = open[(at + dir + open.length) % open.length]!
  return { ...state, focusId: next.id, focusForced: true }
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
  return `${open.indexOf(item) + 1}/${open.length} open · ${heading(item)}`
}

// The one heading formatter: tag, id, the answer when there is one, then the title.
export const heading = (item: CardItem): string =>
  `${typeTag(item.type)} ${item.id}${item.answer ? ` ${item.answer}` : ''}: ${item.title}`

// Heading for an opened history item, so it reads like the card it was.
export const historyLine = (item: CardItem): string => `history · ${heading(item)}`
