import { describe, expect, test } from 'claude-code/testing'
import { mirrorTurn, answer, answerFor, answerLabel, collapsedLine, emptyState, focused, list, post, postOrUpdate, step, update, takeAnswers, toggleMinimised, isMinimised, focusLine, history, reopen, typeTag, historyLine, answerNow } from './store'

const ok = (r: ReturnType<typeof post>) => {
  if ('error' in r) throw new Error(r.error)
  return r
}
const base = { type: 'fyi', title: 't', body: 'b' } as const

describe('card store', () => {
  test('issues ids ac1, ac2 in sequence', () => {
    const a = ok(post(emptyState(), base, 1))
    const b = ok(post(a.state, base, 2))
    expect([a.item.id, b.item.id]).toEqual(['ac1', 'ac2'])
    expect(a.item).toMatchObject({ status: 'open', blocking: false, createdAt: 1 })
  })

  test('never reuses an id after items are gone', () => {
    const a = ok(post(emptyState(), base, 1))
    const trimmed = { ...a.state, items: [] }
    expect(ok(post(trimmed, base, 2)).item.id).toBe('ac2')
  })

  test('accepts a 10 line body and rejects 11', () => {
    const lines = (n: number) => Array.from({ length: n }, (_, i) => `l${i}`).join('\n')
    expect('error' in post(emptyState(), { ...base, body: lines(10) }, 1)).toBe(false)
    expect('error' in post(emptyState(), { ...base, body: lines(11) }, 1)).toBe(true)
  })

  test('rejects empty or multi-line titles and commands on non-instructions', () => {
    expect('error' in post(emptyState(), { ...base, title: '  ' }, 1)).toBe(true)
    expect('error' in post(emptyState(), { ...base, title: 'a\nb' }, 1)).toBe(true)
    expect('error' in post(emptyState(), { ...base, commands: ['ls'] }, 1)).toBe(true)
    expect('error' in post(emptyState(), { ...base, type: 'instruction', commands: ['ls'] }, 1)).toBe(false)
  })

  test('orders open items warnings first then oldest first, and filters by status', () => {
    let s = emptyState()
    s = ok(post(s, { ...base, title: 'first' }, 1)).state
    s = ok(post(s, { ...base, title: 'second' }, 2)).state
    s = ok(post(s, { ...base, type: 'warning', title: 'late warning' }, 3)).state
    expect(list(s, 'open').map(i => i.title)).toEqual(['late warning', 'first', 'second'])
    const done = { ...s, items: s.items.map(i => (i.id === 'ac1' ? { ...i, status: 'done' as const } : i)) }
    expect(list(done, 'done').map(i => i.id)).toEqual(['ac1'])
    expect(list(done).length).toBe(3)
  })

  test('builds the collapsed line from the first ordered open item', () => {
    let s = ok(post(emptyState(), { ...base, title: 'pick one' }, 1)).state
    s = ok(post(s, { ...base, title: 'second' }, 2)).state
    expect(collapsedLine(s)).toBe('1/2 open · FYI ac1: pick one')
    s = ok(post(s, { ...base, type: 'warning', title: 'careful' }, 3)).state
    expect(collapsedLine(s)).toBe('1/3 open · W ac3: careful')
  })

  test('returns null for an empty card or when nothing is open', () => {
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

    test('steps forward and back through open items, wrapping', () => {
      let s = three()
      expect(focused(s)?.id).toBe('ac1')
      s = step(s, 1)
      expect(focused(s)?.id).toBe('ac2')
      expect(collapsedLine(s)).toBe('2/3 open · FYI ac2: two')
      s = step(step(s, 1), 1)
      expect(focused(s)?.id).toBe('ac1')
      expect(focused(step(s, -1))?.id).toBe('ac3')
    })

    test('does nothing with zero or one open item', () => {
      const one = ok(post(emptyState(), base, 1)).state
      expect(step(one, 1)).toEqual(one)
      expect(step(one, -1)).toEqual(one)
      expect(step(emptyState(), 1)).toEqual(emptyState())
    })

    test('falls back to the first open item when the focused one is answered', () => {
      let s = step(three(), 1)
      s = ('state' in answer(s, 'ac2', 5) ? (answer(s, 'ac2', 5) as { state: typeof s }).state : s)
      expect(focused(s)?.id).toBe('ac1')
      expect(collapsedLine(s)).toBe('1/2 open · FYI ac1: one')
    })

    test('falls back when focusId is missing or unknown', () => {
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

    test('maps each type to its answer word and label', () => {
      expect(answerFor('decision')).toBe('yes')
      expect(answerFor('instruction')).toBe('done')
      expect(answerFor('fyi')).toBe('ack')
      expect(answerFor('warning')).toBe('ack')
      expect(answerLabel('decision')).toBe('Yes')
      expect(answerLabel('instruction')).toBe('Done')
      expect(answerLabel('fyi')).toBe('Ack')
      expect(answerLabel('warning')).toBe('Ack')
    })

    test('answering closes the item, records it, and moves the collapsed line on', () => {
      let s = ok(post(emptyState(), { ...base, type: 'decision', title: 'pick' }, 1)).state
      s = ok(post(s, { ...base, title: 'second' }, 2)).state
      const input = JSON.stringify(s)
      const r = okA(answer(s, 'ac1', 9))
      expect(JSON.stringify(s)).toBe(input)
      expect(r.item).toMatchObject({ status: 'done', answer: 'yes', answeredAt: 9 })
      expect(list(r.state, 'open').map(i => i.id)).toEqual(['ac2'])
      expect(collapsedLine(r.state)).toBe('1/1 open · FYI ac2: second')
      expect(r.state.unread).toEqual(['ac1 yes'])
    })

    test('rejects unknown ids and double answers', () => {
      const s = ok(post(emptyState(), base, 1)).state
      expect('error' in answer(s, 'ac9', 2)).toBe(true)
      const r = okA(answer(s, 'ac1', 2))
      expect('error' in answer(r.state, 'ac1', 3)).toBe(true)
    })

    test('treats state persisted without unread as empty', () => {
      const old = { items: [], nextId: 1 } as unknown as ReturnType<typeof emptyState>
      const s = ok(post(old, base, 1)).state
      expect(okA(answer(s, 'ac1', 2)).state.unread).toEqual(['ac1 ack'])
      expect(takeAnswers(old)).toMatchObject({ line: null, state: { unread: [] } })
    })

    test('takeAnswers builds the line once and clears unread', () => {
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

  test('toggles minimised and treats absent as expanded', () => {
    const s = ok(post(emptyState(), base, 1)).state
    expect(isMinimised(s)).toBe(false)
    const m = toggleMinimised(s)
    expect(isMinimised(m)).toBe(true)
    expect(isMinimised(toggleMinimised(m))).toBe(false)
  })

  test('posting expands the card again', () => {
    const m = toggleMinimised(ok(post(emptyState(), base, 1)).state)
    expect(isMinimised(ok(post(m, base, 2)).state)).toBe(false)
  })
})

describe('warnings show first', () => {
  const build = () => {
    let s = emptyState()
    s = ok(post(s, { ...base, title: 'f1' }, 1)).state
    s = ok(post(s, { ...base, type: 'warning', title: 'w1' }, 2)).state
    s = ok(post(s, { ...base, type: 'warning', title: 'w2' }, 3)).state
    return s
  }

  test('the arrows reach every open item, warnings first, both ways', () => {
    let s = build()
    const seen = [focused(s)?.title]
    for (let i = 0; i < 3; i++) seen.push(focused((s = step(s, 1)))?.title)
    expect(seen).toEqual(['w1', 'w2', 'f1', 'w1'])
    expect(focused(step(build(), -1))?.title).toBe('f1')
  })

  test('the arrows still move with a single warning open', () => {
    let s = ok(post(emptyState(), { ...base, title: 'f1' }, 1)).state
    s = ok(post(s, { ...base, type: 'warning', title: 'w1' }, 2)).state
    expect(focused(s)?.title).toBe('w1')
    s = step(s, 1)
    expect(focused(s)?.title).toBe('f1')
    expect(focused(step(s, 1))?.title).toBe('w1')
  })

  test('a new warning takes the card back after the person stepped away', () => {
    const away = step(build(), -1)
    expect(focused(away)?.title).toBe('f1')
    const s = ok(post(away, { ...base, type: 'warning', title: 'w3' }, 4)).state
    expect(focused(s)?.type).toBe('warning')
  })

  test('answering an item stepped to goes back to the open warning', () => {
    const r = answer(step(build(), -1), 'ac1', 9)
    if ('error' in r) throw new Error(r.error)
    expect(focused(r.state)?.title).toBe('w1')
  })

  test('releases after the warnings are acked', () => {
    let s = build()
    s = (answer(s, 'ac2', 5) as { state: typeof s }).state
    s = (answer(s, 'ac3', 6) as { state: typeof s }).state
    expect(focused(s)?.id).toBe('ac1')
  })
})

describe('body trimming', () => {
  const lines = (n: number) => Array.from({ length: n }, (_, i) => `l${i}`).join('\n')
  test('accepts 10 lines plus a trailing newline and stores it trimmed', () => {
    const r = ok(post(emptyState(), { ...base, body: lines(10) + '\n\n ' }, 1))
    expect(r.item.body).toBe(lines(10))
  })
  test('rejects 11 lines', () => {
    expect('error' in post(emptyState(), { ...base, body: lines(11) + '\n' }, 1)).toBe(true)
  })
})

describe('update', () => {
  const seeded = () => {
    let s = ok(post(emptyState(), { ...base, title: 'a' }, 1)).state
    s = ok(post(s, { ...base, title: 'b' }, 2)).state
    return { ...s, minimised: true }
  }
  test('rewrites in place, focuses it and un-minimises', () => {
    const r = update(seeded(), 'ac2', { body: 'new body\n', title: 'B2' })
    if ('error' in r) throw new Error(r.error)
    expect(r.item).toMatchObject({ id: 'ac2', title: 'B2', body: 'new body' })
    expect(r.state.items.map(i => i.id)).toEqual(['ac1', 'ac2'])
    expect(r.state.focusId).toBe('ac2')
    expect(isMinimised(r.state)).toBe(false)
  })
  test('errors on unknown id, empty patch, long body, bad title', () => {
    expect('error' in update(seeded(), 'ac9', { body: 'x' })).toBe(true)
    expect('error' in update(seeded(), 'ac1', {})).toBe(true)
    expect('error' in update(seeded(), 'ac1', { body: Array(11).fill('x').join('\n') })).toBe(true)
    expect('error' in update(seeded(), 'ac1', { title: 'a\nb' })).toBe(true)
  })
})

describe('an updated item shows while a warning is open', () => {
  const build = () => {
    let s = ok(post(emptyState(), { ...base, title: 'f1' }, 1)).state
    s = ok(post(s, { ...base, type: 'warning', title: 'w1' }, 2)).state
    s = ok(post(s, { ...base, type: 'warning', title: 'w2' }, 3)).state
    return s
  }
  const upd = (s: ReturnType<typeof build>, id: string) => {
    const r = update(s, id, { body: 'new' })
    if ('error' in r) throw new Error(r.error)
    return r.state
  }
  test('shows an updated non-warning while a warning is open', () => {
    expect(focused(upd(build(), 'ac1'))?.id).toBe('ac1')
  })
  test('the arrows step on from it', () => {
    expect(focused(step(upd(build(), 'ac1'), 1))?.title).toBe('w1')
    expect(focused(step(upd(build(), 'ac1'), -1))?.title).toBe('w2')
  })
  test('answering the item releases it', () => {
    const r = answer(upd(build(), 'ac1'), 'ac1', 9)
    if ('error' in r) throw new Error(r.error)
    expect(focused(r.state)?.type).toBe('warning')
  })
  test('a plain focusId on a non-warning is still ignored', () => {
    expect(focused({ ...build(), focusId: 'ac1' })?.type).toBe('warning')
  })
})

describe('indent is kept', () => {
  test('post keeps the first line indent and trims the tail', () => {
    expect(ok(post(emptyState(), { ...base, body: '  indented\n  more\n\n ' }, 1)).item.body).toBe('  indented\n  more')
  })
  test('update keeps the first line indent', () => {
    const s = ok(post(emptyState(), base, 1)).state
    const r = update(s, 'ac1', { body: '    code\n' })
    if ('error' in r) throw new Error(r.error)
    expect(r.item.body).toBe('    code')
  })
  test('a whitespace-only body becomes empty', () => {
    expect(ok(post(emptyState(), { ...base, body: ' \n ' }, 1)).item.body).toBe('')
  })
})

describe('history and reopen', () => {
  const seeded = () => {
    let s = ok(post(emptyState(), { ...base, title: 'a' }, 1)).state
    s = ok(post(s, { ...base, title: 'b' }, 2)).state
    s = ok(post(s, { ...base, title: 'c' }, 3)).state
    s = (answer(s, 'ac2', 10) as { state: typeof s }).state
    s = (answer(s, 'ac1', 20) as { state: typeof s }).state
    return s
  }
  test('lists done items newest-answered first', () => {
    expect(history(seeded()).map(i => i.id)).toEqual(['ac1', 'ac2'])
    expect(history(emptyState())).toEqual([])
  })
  test('reopen keeps the id, clears the answer, focuses it and keeps nextId', () => {
    const s = seeded()
    const r = reopen(s, 'ac2')
    if ('error' in r) throw new Error(r.error)
    expect(r.item.id).toBe('ac2')
    expect(r.item.status).toBe('open')
    expect(r.item.answer).toBeUndefined()
    expect(r.item.answeredAt).toBeUndefined()
    expect(r.state.focusId).toBe('ac2')
    expect(r.state.nextId).toBe(s.nextId)
    expect(history(r.state).map(i => i.id)).toEqual(['ac1'])
    expect(ok(post(r.state, base, 31)).item.id).toBe('ac4')
  })
  test('reopen errors on unknown or open ids', () => {
    expect('error' in reopen(seeded(), 'ac9')).toBe(true)
    expect('error' in reopen(seeded(), 'ac3')).toBe(true)
  })
  test('a reopened non-warning stays focused while a warning is open', () => {
    let s = seeded()
    s = ok(post(s, { ...base, type: 'warning', title: 'w' }, 40)).state
    const r = reopen(s, 'ac2')
    if ('error' in r) throw new Error(r.error)
    expect(focused(r.state)?.id).toBe('ac2')
  })
})

describe('mirrorTurn', () => {
  const tu = (s: ReturnType<typeof emptyState>) => s.items.filter(i => i.turnUpdate)
  test('posts a turn update on the first call', () => {
    const s = mirrorTurn(emptyState(), { recap: 'Did it\n\n' }, 5)!
    expect(s.items).toHaveLength(1)
    expect(s.items[0]).toMatchObject({ id: 'ac1', type: 'fyi', title: 'Turn update', body: 'Did it', status: 'open', turnUpdate: true })
  })
  test('rewrites the same item on the second call', () => {
    const a = mirrorTurn(emptyState(), { recap: 'one' }, 5)!
    const b = mirrorTurn(a, { recap: 'two' }, 9)!
    expect(tu(b)).toHaveLength(1)
    expect(tu(b)[0]).toMatchObject({ id: 'ac1', body: 'two', createdAt: 9 })
  })
  test('posts a fresh turn update after ack', () => {
    const a = mirrorTurn(emptyState(), { recap: 'one' }, 5)!
    const acked = answer(a, 'ac1', 'ack', 6)
    if ('error' in acked) throw new Error(acked.error)
    const b = mirrorTurn(acked.state, { recap: 'two' }, 9)!
    expect(b.items.map(i => [i.id, i.status])).toEqual([['ac1', 'done'], ['ac2', 'open']])
  })
  test('an ask posts the decision, trimmed, with the recap and no turn update', () => {
    const s = mirrorTurn(emptyState(), { ask: ' Ship it? ', recap: 'Did it' }, 5)
    expect(s.items).toHaveLength(1)
    expect(s.items[0]).toMatchObject({ type: 'decision', title: 'Ship it?', body: 'Did it', status: 'open' })
  })
  test('rewrites the body of an open decision with the same title', () => {
    const a = mirrorTurn(emptyState(), { ask: 'Ship it?', recap: 'x' }, 1)!
    const b = mirrorTurn(a, { ask: 'Ship it?', recap: 'y' }, 2)!
    const ds = b.items.filter(i => i.type === 'decision')
    expect(ds).toHaveLength(1)
    expect(ds[0]!.body).toBe('y')
    expect(b.items).toHaveLength(1)
  })
  test('cuts a long recap to 10 lines', () => {
    const recap = Array.from({ length: 15 }, (_, i) => `l${i}`).join('\n')
    expect(mirrorTurn(emptyState(), { ask: 'q', recap }, 1)!.items.every(i => i.body.split('\n').length === 10)).toBe(true)
  })
  test('an ask leaves an existing turn update untouched', () => {
    const a = mirrorTurn(emptyState(), { recap: 'one' }, 1)
    const b = mirrorTurn(a, { ask: 'Ship it?', recap: 'two' }, 2)
    expect(tu(b)[0]).toMatchObject({ body: 'one', createdAt: 1 })
  })
  test('card items this turn: no turn update posted or rewritten', () => {
    expect(mirrorTurn(emptyState(), { recap: 'x', cardWritten: true }, 1).items).toHaveLength(0)
    const a = mirrorTurn(emptyState(), { recap: 'one' }, 1)
    expect(mirrorTurn(a, { recap: 'two', cardWritten: true }, 2)).toEqual(a)
  })
  test('card items this turn still post the decision from an ask', () => {
    const s = mirrorTurn(emptyState(), { ask: 'q?', recap: 'x', cardWritten: true }, 1)
    expect(s.items.map(i => i.type)).toEqual(['decision'])
  })
  test('without an ask only the turn update exists', () => {
    const s = mirrorTurn(emptyState(), { ask: '  ', recap: 'x' }, 1)!
    expect(s.items.map(i => i.type)).toEqual(['fyi'])
  })
})

describe('mirrorTurn matching an open decision', () => {
  const posted = (title: string, extra: object = {}) =>
    ok(post(emptyState(), { type: 'decision', title, body: 'mine', ...extra }, 1)).state

  test('ignores case, surrounding space and trailing punctuation', () => {
    const s = mirrorTurn(posted('Run the code review'), { ask: ' run the code Review?! ', recap: 'r' }, 2)
    expect(s.items).toHaveLength(1)
  })

  test('a different title still posts its own decision', () => {
    expect(mirrorTurn(posted('Run the code review'), { ask: 'Run the tests?' }, 2).items).toHaveLength(2)
  })

  test('leaves a posted body alone, last or not', () => {
    for (const extra of [{}, { last: true }]) {
      const before = posted('Run the code review', extra)
      expect(mirrorTurn(before, { ask: 'Run the code review?', recap: 'recap' }, 2)).toEqual(before)
    }
  })

  test('leaves a mirrored body alone once card_update rewrote it', () => {
    const a = mirrorTurn(emptyState(), { ask: 'Ship it?', recap: 'one' }, 1)
    const u = update(a, 'ac1', { body: 'mine' })
    if ('error' in u) throw new Error(u.error)
    expect(mirrorTurn(u.state, { ask: 'Ship it?', recap: 'two' }, 2).items[0]!.body).toBe('mine')
  })

  test('a title-only card_update keeps the mirrored body refreshed', () => {
    const a = mirrorTurn(emptyState(), { ask: 'Ship it?', recap: 'one' }, 1)
    const u = update(a, 'ac1', { title: 'Ship it now?' })
    if ('error' in u) throw new Error(u.error)
    expect(mirrorTurn(u.state, { ask: 'Ship it now?', recap: 'two' }, 2).items[0]!.body).toBe('two')
  })
})

describe('focusLine', () => {
  test('names the focused open item', () => {
    let s = ok(post(emptyState(), { ...base, type: 'decision', title: 'Ship it?' }, 1)).state
    s = ok(post(s, base, 2)).state
    expect(focusLine(s)).toBe('Review card open on ac1 (decision): Ship it?. A question without an id is about this item.')
    expect(focusLine(step(s, 1))).toContain('ac2 (fyi)')
  })

  test('is null when minimised or nothing is open', () => {
    const s = ok(post(emptyState(), base, 1)).state
    expect(focusLine(toggleMinimised(s))).toBeNull()
    expect(focusLine(emptyState())).toBeNull()
    const done = answer(s, 'ac1', 2)
    if ('error' in done) throw new Error(done.error)
    expect(focusLine(done.state)).toBeNull()
  })
})

describe('type tags and history line', () => {
  test('maps each type to its tag', () => {
    expect((['decision', 'instruction', 'fyi', 'warning'] as const).map(typeTag)).toEqual(['D', 'I', 'FYI', 'W'])
  })

  test('builds the history heading line from a done item', () => {
    const item = { id: 'ac5', type: 'fyi', title: 'History', body: '', blocking: false, status: 'done', answer: 'ack', createdAt: 1 } as const
    expect(historyLine(item)).toBe('history · FYI ac5 ack: History')
  })

  test('tolerates a done item with no answer', () => {
    const item = { id: 'ac1', type: 'warning', title: 't', body: '', blocking: false, status: 'done', createdAt: 1 } as const
    expect(historyLine(item)).toBe('history · W ac1: t')
  })
})

describe('cm-gr7 regressions', () => {
  const seeded = () => {
    let s = ok(post(emptyState(), { ...base, title: 'a' }, 1)).state
    s = ok(post(s, { ...base, title: 'b' }, 2)).state
    return s
  }

  test('a warning posted after a forced focus beats it', () => {
    const forced = update(seeded(), 'ac1', { body: 'new' })
    if ('error' in forced) throw new Error(forced.error)
    expect(focused(forced.state)?.id).toBe('ac1')
    const s = ok(post(forced.state, { ...base, type: 'warning', title: 'w' }, 3)).state
    expect(focused(s)?.type).toBe('warning')
  })

  test('a forced focus on a non-warning still wins over an older warning', () => {
    let s = ok(post(emptyState(), { ...base, type: 'warning', title: 'w' }, 1)).state
    s = ok(post(s, base, 2)).state
    const r = update(s, 'ac2', { body: 'x' })
    if ('error' in r) throw new Error(r.error)
    expect(focused(r.state)?.id).toBe('ac2')
  })

  test('post keeps the focus and the forced flag, and un-minimises', () => {
    const stepped = step(seeded(), 1)
    const s = ok(post({ ...stepped, minimised: true }, base, 3)).state
    expect(s.focusId).toBe('ac2')
    expect(focused(s)?.id).toBe('ac2')
    expect(isMinimised(s)).toBe(false)
    const forced = update(seeded(), 'ac2', { body: 'x' })
    if ('error' in forced) throw new Error(forced.error)
    expect(ok(post(forced.state, base, 4)).state).toMatchObject({ focusId: 'ac2', focusForced: true })
  })

  test('the wrap_up mirror keeps the person focus', () => {
    const s = mirrorTurn(step(seeded(), 1), { recap: 'x', ask: 'q?' }, 5)
    expect(focused(s)?.id).toBe('ac2')
  })

  test('reopening an old turn update while another is open drops its turnUpdate flag', () => {
    let s = mirrorTurn(emptyState(), { recap: 'one' }, 1)
    const a = answer(s, 'ac1', 2)
    if ('error' in a) throw new Error(a.error)
    s = mirrorTurn(a.state, { recap: 'two' }, 3)
    const r = reopen(s, 'ac1')
    if ('error' in r) throw new Error(r.error)
    expect(r.item.turnUpdate).toBeUndefined()
    expect(r.state.items.filter(i => i.turnUpdate && i.status === 'open')).toHaveLength(1)
  })

  test('reopening a turn update with no other open one keeps its flag', () => {
    const s = mirrorTurn(emptyState(), { recap: 'one' }, 1)
    const a = answer(s, 'ac1', 2)
    if ('error' in a) throw new Error(a.error)
    const r = reopen(a.state, 'ac1')
    if ('error' in r) throw new Error(r.error)
    expect(r.item.turnUpdate).toBe(true)
  })

  test('reopen adds a reopened line to unread', () => {
    const a = answer(seeded(), 'ac1', 2)
    if ('error' in a) throw new Error(a.error)
    const r = reopen(takeAnswers(a.state).state, 'ac1')
    if ('error' in r) throw new Error(r.error)
    expect(r.state.unread).toEqual(['ac1 reopened'])
  })
})

describe('answerNow (card_answer)', () => {
  const open = () => ok(post(emptyState(), { ...base, type: 'decision', title: 'q' }, 1)).state
  test('answers with the type word and leaves unread untouched', () => {
    const r = answerNow(open(), 'ac1', undefined, 5)
    if ('error' in r) throw new Error(r.error)
    expect(r.item).toMatchObject({ status: 'done', answer: 'yes', answeredAt: 5 })
    expect(r.state.unread).toEqual([])
  })
  test('takes an explicit answer and a note', () => {
    const r = answerNow(open(), 'ac1', 'ack', 5, 'said so in chat')
    if ('error' in r) throw new Error(r.error)
    expect(r.item).toMatchObject({ answer: 'ack', note: 'said so in chat' })
  })
  test('errors on unknown and already-done ids', () => {
    expect('error' in answerNow(open(), 'ac9', undefined, 5)).toBe(true)
    const r = answerNow(open(), 'ac1', undefined, 5)
    if ('error' in r) throw new Error(r.error)
    expect('error' in answerNow(r.state, 'ac1', undefined, 6)).toBe(true)
  })
})

describe('pin to the end (last)', () => {
  const seeded = () => {
    let s = ok(post(emptyState(), { ...base, title: 'review', last: true }, 1)).state
    s = ok(post(s, { ...base, title: 'one' }, 2)).state
    return ok(post(s, { ...base, title: 'two' }, 3)).state
  }
  const titles = (s: ReturnType<typeof emptyState>) => list(s, 'open').map(i => i.title)

  test('posted first but shown last', () => {
    expect(titles(seeded())).toEqual(['one', 'two', 'review'])
    expect(focused(seeded())?.title).toBe('one')
    expect(collapsedLine(seeded())).toBe('1/3 open · FYI ac2: one')
  })

  test('stays last after more posts and a turn update', () => {
    let s = ok(post(seeded(), { ...base, title: 'three' }, 4)).state
    s = mirrorTurn(s, { recap: 'x' }, 5)
    expect(titles(s)).toEqual(['one', 'two', 'three', 'Turn update', 'review'])
  })

  test('a last warning still sorts with the warnings, last items keep oldest first', () => {
    let s = ok(post(seeded(), { ...base, type: 'warning', title: 'w', last: true }, 4)).state
    s = ok(post(s, { ...base, title: 'review 2', last: true }, 5)).state
    expect(titles(s)).toEqual(['w', 'one', 'two', 'review', 'review 2'])
  })

  test('shown once the others are answered', () => {
    let s = seeded()
    for (const id of ['ac2', 'ac3']) {
      const r = answer(s, id, 4)
      if ('error' in r) throw new Error(r.error)
      s = r.state
    }
    expect(focused(s)?.title).toBe('review')
    expect(collapsedLine(s)).toBe('1/1 open · FYI ac1: review')
  })

  test('stepping back from the first item reaches it', () => {
    expect(focused(step(seeded(), -1))?.title).toBe('review')
  })

  test('reopen keeps the flag', () => {
    const a = answer(seeded(), 'ac1', 4)
    if ('error' in a) throw new Error(a.error)
    const r = reopen(a.state, 'ac1')
    if ('error' in r) throw new Error(r.error)
    expect(r.item.last).toBe(true)
  })

  test('an ordinary post carries no flag', () => {
    expect(ok(post(emptyState(), { ...base, last: false }, 1)).item.last).toBeUndefined()
  })
})

describe('a new item takes focus from a last item', () => {
  const onReview = () => ok(post(emptyState(), { ...base, title: 'review', last: true }, 1)).state
  const stepped = () => step(ok(post(onReview(), { ...base, title: 'one' }, 2)).state, -1)

  test('post moves focus off the shown last item', () => {
    for (const s of [onReview(), stepped()]) {
      expect(focused(s)?.title).toBe('review')
      expect(focused(ok(post(s, { ...base, title: 'new' }, 3)).state)?.title).toBe('new')
    }
  })

  test('also over an open warning', () => {
    let s = ok(post(onReview(), { ...base, type: 'warning', title: 'w' }, 2)).state
    s = step(s, -1)
    expect(focused(s)?.title).toBe('review')
    expect(focused(ok(post(s, { ...base, title: 'new' }, 3)).state)?.title).toBe('new')
  })

  test('a mirrored item moves it too', () => {
    expect(focused(mirrorTurn(onReview(), { recap: 'x' }, 3))?.title).toBe('Turn update')
    expect(focused(mirrorTurn(onReview(), { ask: 'q?' }, 3))?.title).toBe('q?')
  })

  test('another last item does not take it', () => {
    expect(focused(ok(post(onReview(), { ...base, title: 'review 2', last: true }, 3)).state)?.title).toBe('review')
  })
})

describe('postOrUpdate', () => {
  const review = { type: 'decision', title: 'Run the code review', body: 'old' } as const
  const send = (state: ReturnType<typeof emptyState>, input: Parameters<typeof post>[1], now: number) => {
    const r = postOrUpdate(state, input, now)
    if ('error' in r) throw new Error(r.error)
    return r
  }

  test('a post repeating an open title rewrites that item and hands back the old one', () => {
    const first = send(emptyState(), review, 1)
    const r = send(first.state, { ...review, title: 'run the code review?', body: 'new', last: true }, 2)
    expect(r.replaced?.body).toBe('old')
    expect(r.state.items).toHaveLength(1)
    expect(r.item).toMatchObject({ id: 'ac1', title: 'run the code review?', body: 'new', last: true })
    expect(r.state.items[0]).toEqual(r.item)
  })

  test('a repeat takes the new commands, or none, and keeps its pin unless told otherwise', () => {
    const step1 = { type: 'instruction', title: 'Deploy', body: 'b' } as const
    const first = send(emptyState(), { ...step1, commands: ['old'], last: true }, 1)
    expect(send(first.state, { ...step1, commands: ['new'] }, 2).item).toMatchObject({ commands: ['new'], last: true })
    const bare = send(first.state, { ...step1, last: false }, 2).item
    expect(bare.commands).toBeUndefined()
    expect(bare.last).toBeUndefined()
  })

  test('a different type, a different title or an answered item gets a new one', () => {
    const first = send(emptyState(), review, 1)
    expect(send(first.state, { ...review, type: 'fyi' }, 2).item.id).toBe('ac2')
    expect(send(first.state, { ...review, title: 'Commit it' }, 2).item.id).toBe('ac2')
    const closed = answer(first.state, 'ac1', 2)
    if ('error' in closed) throw new Error(closed.error)
    const r = send(closed.state, review, 3)
    expect(r.item.id).toBe('ac2')
    expect(r.replaced).toBeUndefined()
  })

  test('a post titled "Turn update" never lands in the turn update item, which the next recap overwrites', () => {
    const s = mirrorTurn(emptyState(), { recap: 'r' }, 1)
    expect(send(s, { type: 'fyi', title: 'Turn update', body: 'mine' }, 2).item.id).toBe('ac2')
  })

  test('a repeat leaves the card on the item being read', () => {
    const a = send(emptyState(), { ...review, title: 'Pick colour' }, 1)
    const b = send(a.state, { ...review, title: 'Pick size' }, 2)
    const c = send(b.state, { ...review, last: true }, 3)
    expect(focused(send(c.state, { ...review, title: 'Pick size', body: 'x' }, 4).state)?.id).toBe('ac1')
    expect(focused(send(c.state, { ...review, body: 'x' }, 4).state)?.id).toBe('ac1')
  })

  test('a repeat does not cover an open warning', () => {
    const a = send(emptyState(), review, 1)
    const b = send(a.state, { type: 'warning', title: 'w', body: 'b' }, 2)
    expect(focused(send(b.state, { ...review, body: 'x' }, 3).state)?.id).toBe('ac2')
  })

  test('a repeat takes the card off a last item and expands it, as a new post does', () => {
    const a = send(emptyState(), { ...review, last: true }, 1)
    const b = send(a.state, { ...review, title: 'Pick size' }, 2)
    const onReview = toggleMinimised(step(b.state, 1))
    const r = send(onReview, { ...review, title: 'Pick size', body: 'x' }, 3).state
    expect(focused(onReview)?.id).toBe('ac1')
    expect(focused(r)?.id).toBe('ac2')
    expect(isMinimised(r)).toBe(false)
  })

  test('a repeat is held to the same limits as a new post', () => {
    const first = send(emptyState(), review, 1)
    expect('error' in postOrUpdate(first.state, { ...review, body: Array(11).fill('l').join('\n') }, 2)).toBe(true)
    expect('error' in postOrUpdate(first.state, { ...review, commands: ['x'] }, 2)).toBe(true)
  })
})

describe('update commands', () => {
  test('replaces an instruction\'s commands and refuses them elsewhere', () => {
    const a = ok(post(emptyState(), { type: 'instruction', title: 'Deploy', body: 'b', commands: ['old'] }, 1))
    const r = update(a.state, 'ac1', { commands: ['new'] })
    expect('error' in r ? r.error : r.item).toMatchObject({ body: 'b', commands: ['new'] })
    const b = ok(post(emptyState(), base, 1))
    expect('error' in update(b.state, 'ac1', { commands: ['x'] })).toBe(true)
  })
})
