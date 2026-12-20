import { describe, expect, it } from 'vitest'
import { answer, answerFor, answerLabel, collapsedLine, emptyState, focused, list, post, step, update, takeAnswers, toggleMinimised, isMinimised, focusLine } from './store'

const ok = (r: ReturnType<typeof post>) => {
  if ('error' in r) throw new Error(r.error)
  return r
}
const base = { type: 'fyi', title: 't', body: 'b' } as const

describe('card store', () => {
  it('issues ids ac1, ac2 in sequence', () => {
    const a = ok(post(emptyState(), base, 1))
    const b = ok(post(a.state, base, 2))
    expect([a.item.id, b.item.id]).toEqual(['ac1', 'ac2'])
    expect(a.item).toMatchObject({ status: 'open', blocking: false, createdAt: 1 })
  })

  it('never reuses an id after items are gone', () => {
    const a = ok(post(emptyState(), base, 1))
    const trimmed = { ...a.state, items: [] }
    expect(ok(post(trimmed, base, 2)).item.id).toBe('ac2')
  })

  it('accepts a 10 line body and rejects 11', () => {
    const lines = (n: number) => Array.from({ length: n }, (_, i) => `l${i}`).join('\n')
    expect('error' in post(emptyState(), { ...base, body: lines(10) }, 1)).toBe(false)
    expect('error' in post(emptyState(), { ...base, body: lines(11) }, 1)).toBe(true)
  })

  it('rejects empty or multi-line titles and commands on non-instructions', () => {
    expect('error' in post(emptyState(), { ...base, title: '  ' }, 1)).toBe(true)
    expect('error' in post(emptyState(), { ...base, title: 'a\nb' }, 1)).toBe(true)
    expect('error' in post(emptyState(), { ...base, commands: ['ls'] }, 1)).toBe(true)
    expect('error' in post(emptyState(), { ...base, type: 'instruction', commands: ['ls'] }, 1)).toBe(false)
  })

  it('orders open items warnings first then oldest first, and filters by status', () => {
    let s = emptyState()
    s = ok(post(s, { ...base, title: 'first' }, 1)).state
    s = ok(post(s, { ...base, title: 'second' }, 2)).state
    s = ok(post(s, { ...base, type: 'warning', title: 'late warning' }, 3)).state
    expect(list(s, 'open').map(i => i.title)).toEqual(['late warning', 'first', 'second'])
    const done = { ...s, items: s.items.map(i => (i.id === 'ac1' ? { ...i, status: 'done' as const } : i)) }
    expect(list(done, 'done').map(i => i.id)).toEqual(['ac1'])
    expect(list(done).length).toBe(3)
  })

  it('builds the collapsed line from the first ordered open item', () => {
    let s = ok(post(emptyState(), { ...base, title: 'pick one' }, 1)).state
    s = ok(post(s, { ...base, title: 'second' }, 2)).state
    expect(collapsedLine(s)).toBe('1/2 open · ac1: pick one')
    s = ok(post(s, { ...base, type: 'warning', title: 'careful' }, 3)).state
    expect(collapsedLine(s)).toBe('1/3 open · ac3: careful')
  })

  it('returns null for an empty card or when nothing is open', () => {
    expect(collapsedLine(emptyState())).toBeNull()
    const s = ok(post(emptyState(), base, 1)).state
    expect(collapsedLine({ ...s, items: s.items.map(i => ({ ...i, status: 'done' as const })) })).toBeNull()
  })

  describe('focus', () => {
    const three = () => {
      let s = ok(post(emptyState(), { ...base, title: 'one' }, 1)).state
      s = ok(post(s, { ...base, title: 'two' }, 2)).state
      return ok(post(s, { ...base, title: 'three' }, 3)).state
    }

    it('steps forward and back through open items, wrapping', () => {
      let s = three()
      expect(focused(s)?.id).toBe('ac1')
      s = step(s, 1)
      expect(focused(s)?.id).toBe('ac2')
      expect(collapsedLine(s)).toBe('2/3 open · ac2: two')
      s = step(step(s, 1), 1)
      expect(focused(s)?.id).toBe('ac1')
      expect(focused(step(s, -1))?.id).toBe('ac3')
    })

    it('does nothing with zero or one open item', () => {
      const one = ok(post(emptyState(), base, 1)).state
      expect(step(one, 1)).toEqual(one)
      expect(step(one, -1)).toEqual(one)
      expect(step(emptyState(), 1)).toEqual(emptyState())
    })

    it('falls back to the first open item when the focused one is answered', () => {
      let s = step(three(), 1)
      s = ('state' in answer(s, 'ac2', 5) ? (answer(s, 'ac2', 5) as { state: typeof s }).state : s)
      expect(focused(s)?.id).toBe('ac1')
      expect(collapsedLine(s)).toBe('1/2 open · ac1: one')
    })

    it('falls back when focusId is missing or unknown', () => {
      const s = three()
      expect(focused({ ...s, focusId: 'ac99' })?.id).toBe('ac1')
      expect(focused(emptyState())).toBeUndefined()
    })
  })

  describe('answers', () => {
    const okA = (r: ReturnType<typeof answer>) => {
      if ('error' in r) throw new Error(r.error)
      return r
    }

    it('maps each type to its answer word and label', () => {
      expect(answerFor('decision')).toBe('yes')
      expect(answerFor('instruction')).toBe('done')
      expect(answerFor('fyi')).toBe('ack')
      expect(answerFor('warning')).toBe('ack')
      expect(answerLabel('decision')).toBe('Yes')
      expect(answerLabel('instruction')).toBe('Done')
      expect(answerLabel('fyi')).toBe('Ack')
      expect(answerLabel('warning')).toBe('Ack')
    })

    it('answering closes the item, records it, and moves the collapsed line on', () => {
      let s = ok(post(emptyState(), { ...base, type: 'decision', title: 'pick' }, 1)).state
      s = ok(post(s, { ...base, title: 'second' }, 2)).state
      const input = JSON.stringify(s)
      const r = okA(answer(s, 'ac1', 9))
      expect(JSON.stringify(s)).toBe(input)
      expect(r.item).toMatchObject({ status: 'done', answer: 'yes', answeredAt: 9 })
      expect(list(r.state, 'open').map(i => i.id)).toEqual(['ac2'])
      expect(collapsedLine(r.state)).toBe('1/1 open · ac2: second')
      expect(r.state.unread).toEqual(['ac1 yes'])
    })

    it('rejects unknown ids and double answers', () => {
      const s = ok(post(emptyState(), base, 1)).state
      expect('error' in answer(s, 'ac9', 2)).toBe(true)
      const r = okA(answer(s, 'ac1', 2))
      expect('error' in answer(r.state, 'ac1', 3)).toBe(true)
    })

    it('treats state persisted without unread as empty', () => {
      const old = { items: [], nextId: 1 } as unknown as ReturnType<typeof emptyState>
      const s = ok(post(old, base, 1)).state
      expect(okA(answer(s, 'ac1', 2)).state.unread).toEqual(['ac1 ack'])
      expect(takeAnswers(old)).toMatchObject({ line: null, state: { unread: [] } })
    })

    it('takeAnswers builds the line once and clears unread', () => {
      let s = ok(post(emptyState(), { ...base, type: 'decision' }, 1)).state
      s = ok(post(s, base, 2)).state
      s = okA(answer(s, 'ac1', 3)).state
      s = okA(answer(s, 'ac2', 4)).state
      const t = takeAnswers(s)
      expect(t.line).toBe('Review card answers since last turn: ac1 yes, ac2 ack')
      expect(t.state.unread).toEqual([])
      expect(takeAnswers(t.state).line).toBeNull()
      expect(takeAnswers(emptyState()).line).toBeNull()
    })
  })

  it('toggles minimised and treats absent as expanded', () => {
    const s = ok(post(emptyState(), base, 1)).state
    expect(isMinimised(s)).toBe(false)
    const m = toggleMinimised(s)
    expect(isMinimised(m)).toBe(true)
    expect(isMinimised(toggleMinimised(m))).toBe(false)
  })

  it('posting expands the card again', () => {
    const m = toggleMinimised(ok(post(emptyState(), base, 1)).state)
    expect(isMinimised(ok(post(m, base, 2)).state)).toBe(false)
  })
})

describe('warnings stay pinned', () => {
  const build = () => {
    let s = emptyState()
    s = ok(post(s, { ...base, title: 'f1' }, 1)).state
    s = ok(post(s, { ...base, type: 'warning', title: 'w1' }, 2)).state
    s = ok(post(s, { ...base, type: 'warning', title: 'w2' }, 3)).state
    return s
  }

  it('step cycles among open warnings only and focused stays a warning', () => {
    let s = build()
    expect(focused(s)?.title).toBe('w1')
    s = step(s, 1)
    expect(focused(s)?.title).toBe('w2')
    s = step(s, 1)
    expect(focused(s)?.title).toBe('w1')
    expect(focused({ ...s, focusId: 'ac1' })?.type).toBe('warning')
  })

  it('releases after the warnings are acked', () => {
    let s = build()
    s = (answer(s, 'ac2', 5) as { state: typeof s }).state
    s = (answer(s, 'ac3', 6) as { state: typeof s }).state
    expect(focused(s)?.id).toBe('ac1')
  })
})

describe('body trimming', () => {
  const lines = (n: number) => Array.from({ length: n }, (_, i) => `l${i}`).join('\n')
  it('accepts 10 lines plus a trailing newline and stores it trimmed', () => {
    const r = ok(post(emptyState(), { ...base, body: lines(10) + '\n\n ' }, 1))
    expect(r.item.body).toBe(lines(10))
  })
  it('rejects 11 lines', () => {
    expect('error' in post(emptyState(), { ...base, body: lines(11) + '\n' }, 1)).toBe(true)
  })
})

describe('update', () => {
  const seeded = () => {
    let s = ok(post(emptyState(), { ...base, title: 'a' }, 1)).state
    s = ok(post(s, { ...base, title: 'b' }, 2)).state
    return { ...s, minimised: true }
  }
  it('rewrites in place, focuses it and un-minimises', () => {
    const r = update(seeded(), 'ac2', { body: 'new body\n', title: 'B2' })
    if ('error' in r) throw new Error(r.error)
    expect(r.item).toMatchObject({ id: 'ac2', title: 'B2', body: 'new body' })
    expect(r.state.items.map(i => i.id)).toEqual(['ac1', 'ac2'])
    expect(r.state.focusId).toBe('ac2')
    expect(isMinimised(r.state)).toBe(false)
  })
  it('errors on unknown id, empty patch, long body, bad title', () => {
    expect('error' in update(seeded(), 'ac9', { body: 'x' })).toBe(true)
    expect('error' in update(seeded(), 'ac1', {})).toBe(true)
    expect('error' in update(seeded(), 'ac1', { body: Array(11).fill('x').join('\n') })).toBe(true)
    expect('error' in update(seeded(), 'ac1', { title: 'a\nb' })).toBe(true)
  })
})

describe('focusLine', () => {
  it('names the focused open item', () => {
    let s = ok(post(emptyState(), { ...base, type: 'decision', title: 'Ship it?' }, 1)).state
    s = ok(post(s, base, 2)).state
    expect(focusLine(s)).toBe('Review card open on ac1 (decision): Ship it?. A question without an id is about this item.')
    expect(focusLine(step(s, 1))).toContain('ac2 (fyi)')
  })

  it('is null when minimised or nothing is open', () => {
    const s = ok(post(emptyState(), base, 1)).state
    expect(focusLine(toggleMinimised(s))).toBeNull()
    expect(focusLine(emptyState())).toBeNull()
    const done = answer(s, 'ac1', 2)
    if ('error' in done) throw new Error(done.error)
    expect(focusLine(done.state)).toBeNull()
  })
})
