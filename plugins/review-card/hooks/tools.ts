import { atom, read } from 'claude-code'
import type { Register } from 'claude-code'

import type { CardItem, CardItemType } from '../types'
import { ANSWER_WORDS, CARD_TYPES, MAX_BODY_LINES, answerNow, emptyState, list, postOrUpdate, update } from './store'

// The engine's state scan only reads atoms made in the same file, so each hooks file declares the ones it uses.
const card = atom({ plugin: 'review-card', key: 'items' } as const, emptyState())

const MAX_LISTED = 8
const MAX_TITLE = 60

// Only an equal title is caught by postOrUpdate, so Claude sees what else is open and can merge a similar one.
// The word "ack" matters: a decision closed without a word is recorded as a Yes.
function alsoOpen(others: CardItem[], id: string): string {
  if (others.length === 0) return ''
  const shown = others.slice(0, MAX_LISTED).map(i => `${i.id} ${i.title.slice(0, MAX_TITLE)}`)
  if (others.length > MAX_LISTED) shown.push(`and ${others.length - MAX_LISTED} more`)
  return `. Also open: ${shown.join('; ')}. If one covers the same thing, card_update that one and close ${id} with card_answer, answer "ack", note "merged"`
}

// The model-facing tools: registered at session start, run against the card state.
export const registerTools: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.tool.register({
      name: 'card_post',
      description: `Post one item to the review card above the prompt. type: ${CARD_TYPES.join(' | ')}. title is one line; body is at most ${MAX_BODY_LINES} lines; commands only for instruction items. Check card_list first: if an open item already covers this, use card_update on it instead.`,
      inputSchema: {
        type: 'object',
        properties: {
          type: { type: 'string', enum: CARD_TYPES },
          title: { type: 'string' },
          body: { type: 'string' },
          commands: { type: 'array', items: { type: 'string' } },
          blocking: { type: 'boolean' },
          last: { type: 'boolean', description: 'Keep this item after every other open item, whatever is posted later. For the closing code review. Ignored on warnings.' },
        },
        required: ['type', 'title', 'body'],
      },
      isDeferred: false,
    })
    await $.tool.register({
      name: 'card_list',
      description: 'List review card items as JSON, optionally only those with status open or done.',
      inputSchema: { type: 'object', properties: { status: { type: 'string', enum: ['open', 'done'] } } },
      isDeferred: false,
    })
    await $.tool.register({
      name: 'card_update',
      description: `Rewrite an existing review card item in place (same ${MAX_BODY_LINES}-line body cap), focus it and expand the card. Use it to answer an "expand <id>" request.`,
      inputSchema: {
        type: 'object',
        properties: { id: { type: 'string' }, title: { type: 'string' }, body: { type: 'string' }, commands: { type: 'array', items: { type: 'string' } } },
        required: ['id'],
      },
      isDeferred: false,
    })
    await $.tool.register({
      name: 'card_answer',
      description: "Mark a card item answered when the person answered it in chat, e.g. 'this counts as yes on ac9'.",
      inputSchema: {
        type: 'object',
        properties: { id: { type: 'string' }, answer: { type: 'string', enum: ANSWER_WORDS }, note: { type: 'string' } },
        required: ['id'],
      },
      isDeferred: false,
    })
    return next(e)
  })

  on('tool.run', { tool: 'mcp__review-card__card_update' }, async ($, e) => {
    const input = e as unknown as { id?: string; title?: string; body?: string; commands?: string[] }
    const result = update(await read($, card), String(input.id ?? ''), { title: input.title, body: input.body, commands: input.commands })
    if ('error' in result) return { deny: result.error }
    await $.state.set({ plugin: 'review-card', key: 'items' }, result.state, { lasts: 'transcript' })
    return { result: `updated ${result.item.id}` }
  })

  on('tool.run', { tool: 'mcp__review-card__card_post' }, async ($, e) => {
    const input = e as unknown as {
      type?: CardItemType
      title?: string
      body?: string
      commands?: string[]
      blocking?: boolean
      last?: boolean
    }
    if (!input.type || !CARD_TYPES.includes(input.type)) return { deny: `type must be one of ${CARD_TYPES.join(', ')}` }
    const result = postOrUpdate(
      await read($, card),
      { type: input.type, title: String(input.title ?? ''), body: String(input.body ?? ''), commands: input.commands, blocking: input.blocking, last: input.last },
      Date.now(),
    )
    if ('error' in result) return { deny: result.error }
    await $.state.set({ plugin: 'review-card', key: 'items' }, result.state, { lasts: 'transcript' })
    const { item, replaced } = result
    if (replaced) {
      return { result: `updated ${item.id}, already open with this title. If this is a different matter, restore the old text and post this under its own title. Old text:\n${replaced.body}` }
    }
    return { result: `posted ${item.id}${alsoOpen(list(result.state, 'open').filter(i => i.id !== item.id), item.id)}` }
  })

  on('tool.run', { tool: 'mcp__review-card__card_answer' }, async ($, e) => {
    const input = e as unknown as { id?: string; answer?: string; note?: string }
    if (input.answer !== undefined && !(ANSWER_WORDS as string[]).includes(input.answer)) {
      return { deny: `answer must be one of ${ANSWER_WORDS.join(', ')}` }
    }
    const result = answerNow(await read($, card), String(input.id ?? ''), input.answer as CardItem['answer'], Date.now(), input.note)
    if ('error' in result) return { deny: result.error }
    await $.state.set({ plugin: 'review-card', key: 'items' }, result.state, { lasts: 'transcript' })
    return { result: `answered ${result.item.id} ${result.item.answer}` }
  })

  on('tool.run', { tool: 'mcp__review-card__card_list' }, async ($, e) => {
    const { status } = e as unknown as { status?: CardItem['status'] }
    return { result: JSON.stringify(list(await read($, card), status)) }
  })
}
