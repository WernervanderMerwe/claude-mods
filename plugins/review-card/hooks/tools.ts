import { atom, read } from 'claude-code'
import type { Register } from 'claude-code'

import type { CardItem, CardItemType } from '../types'
import { ANSWER_WORDS, CARD_TYPES, MAX_BODY_LINES, answerNow, emptyState, list, post, update } from './store'

// The engine's state scan only reads atoms made in the same file, so each hooks file declares the ones it uses.
const card = atom({ plugin: 'review-card', key: 'items' } as const, emptyState())

// The model-facing tools: registered at session start, run against the card state.
export const registerTools: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.tool.register({
      name: 'card_post',
      description: `Post one item to the review card above the prompt. type: ${CARD_TYPES.join(' | ')}. title is one line; body is at most ${MAX_BODY_LINES} lines; commands only for instruction items.`,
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
        properties: { id: { type: 'string' }, title: { type: 'string' }, body: { type: 'string' } },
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
    const input = e as unknown as { id?: string; title?: string; body?: string }
    const result = update(await read($, card), String(input.id ?? ''), { title: input.title, body: input.body })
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
    const result = post(
      await read($, card),
      { type: input.type, title: String(input.title ?? ''), body: String(input.body ?? ''), commands: input.commands, blocking: input.blocking, last: input.last },
      Date.now(),
    )
    if ('error' in result) return { deny: result.error }
    await $.state.set({ plugin: 'review-card', key: 'items' }, result.state, { lasts: 'transcript' })
    return { result: `posted ${result.item.id}` }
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
