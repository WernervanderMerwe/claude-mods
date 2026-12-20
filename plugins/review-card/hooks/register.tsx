import { atom, read } from 'claude-code'
import type { Register } from 'claude-code'

import type { CardItem, CardItemType } from '../types'
import {
  answer, answerLabel, collapsedLine, emptyState, focused, isMinimised, list, post, step, takeAnswers, toggleMinimised,
} from './store'

const card = atom({ plugin: 'review-card', key: 'items' } as const, emptyState())

const TYPES: CardItemType[] = ['decision', 'instruction', 'fyi', 'warning']

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.tool.register({
      name: 'card_post',
      description:
        'Post one item to the review card above the prompt. type: decision | instruction | fyi | warning. title is one line; body is at most 10 lines; commands only for instruction items.',
      inputSchema: {
        type: 'object',
        properties: {
          type: { type: 'string', enum: TYPES },
          title: { type: 'string' },
          body: { type: 'string' },
          commands: { type: 'array', items: { type: 'string' } },
          blocking: { type: 'boolean' },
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
    return next(e)
  })

  on('tool.run', { tool: 'mcp__review-card__card_post' }, async ($, e) => {
    const input = e as unknown as {
      type?: CardItemType
      title?: string
      body?: string
      commands?: string[]
      blocking?: boolean
    }
    if (!input.type || !TYPES.includes(input.type)) return { deny: `type must be one of ${TYPES.join(', ')}` }
    const state = await read($, card)
    const result = post(
      state,
      { type: input.type, title: String(input.title ?? ''), body: String(input.body ?? ''), commands: input.commands, blocking: input.blocking },
      Date.now(),
    )
    if ('error' in result) return { deny: result.error }
    await $.state.set({ plugin: 'review-card', key: 'items' }, result.state, { lasts: 'transcript' })
    return { result: `posted ${result.item.id}` }
  })

  on('tool.run', { tool: 'mcp__review-card__card_list' }, async ($, e) => {
    const { status } = e as unknown as { status?: CardItem['status'] }
    return { result: JSON.stringify(list(await read($, card), status)) }
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const state = await read($, card)
    const line = collapsedLine(state)
    const first = focused(state)
    if (line === null || !first || e.props.hasSurvey) return next(e)
    const multiple = list(state, 'open').length > 1
    const { Box, Button, Text } = $.ui.resolve(e)

    const press = async () => {
      const result = answer(await read($, card), first.id, Date.now())
      // answer() targets the id rendered here, which is the focused item.
      if ('error' in result) return
      await $.state.set({ plugin: 'review-card', key: 'items' }, result.state, { lasts: 'transcript' })
      if (first.type === 'decision' && first.blocking) {
        await $.prompt.submit({ text: `yes ${first.id}`, consent: `Pressed Yes on ${first.id}` })
      }
    }

    const move = (dir: 1 | -1) => async () => {
      await $.state.set({ plugin: 'review-card', key: 'items' }, step(await read($, card), dir), { lasts: 'transcript' })
    }

    const toggle = async () => {
      await $.state.set({ plugin: 'review-card', key: 'items' }, toggleMinimised(await read($, card)), { lasts: 'transcript' })
    }

    const minimised = isMinimised(state)

    return (
      <Box flexDirection="column">
        <Box gap="sm">
          <Text>{line}</Text>
          {multiple && <Button key="prev" label="‹" onPress={move(-1)} />}
          {multiple && <Button key="next" label="›" onPress={move(1)} />}
          <Button key={first.id} label={answerLabel(first.type)} onPress={press} />
          <Button key="toggle" label={minimised ? '⌄' : '⌃'} onPress={toggle} />
        </Box>
        {!minimised && first.body !== '' && <Text>{first.body}</Text>}
        {!minimised && first.commands?.map(cmd => <Text key={cmd}>{cmd}</Text>)}
      </Box>
    )
  })

  on('prompt.submit', async ($, e, next) => {
    const { state, line } = takeAnswers(await read($, card))
    if (line === null) return next(e)
    await $.state.set({ plugin: 'review-card', key: 'items' }, state, { lasts: 'transcript' })
    return next({ ...e, context: [...(e.context ?? []), line] })
  })
}
