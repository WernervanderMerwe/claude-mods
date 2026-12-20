import { expect, test } from 'claude-code/testing'

const item = (id: string, type: string, createdAt: number) => ({
  id, type, title: `${type} item`, body: '', blocking: false, status: 'open', createdAt,
})

const BAND = {
  plugin: 'review-card',
  component: 'AbovePrompt',
  props: { hasSurvey: false, isCollapsed: false, isWorking: false },
} as const

for (const surface of ['terminal', 'desktop'] as const) {
  test(`a focused warning draws its Ack button on ${surface}`, async ($, on) => {
    on('state.get', () => ({
      value: {
        value: {
          items: [item('ac1', 'decision', 1), item('ac2', 'instruction', 2), item('ac3', 'fyi', 3), item('ac4', 'warning', 4)],
          nextId: 5,
          unread: [],
        },
        version: 1,
      },
    }))

    const ui = await $.ui.mount({ ...BAND, surface })
    expect((await ui.find({ type: 'Text' }))?.text).toMatch(/W ac4: warning item/)
    expect(await ui.find({ type: 'Button', key: 'ac4' })).toBeTruthy()
    await ui.unmount()
  })
}

const withBody = (minimised?: boolean) => ({
  value: {
    value: {
      items: [{ ...item('ac1', 'warning', 1), body: 'the full body' }],
      nextId: 2,
      unread: [],
      ...(minimised === undefined ? {} : { minimised }),
    },
    version: 1,
  },
})

for (const surface of ['terminal', 'desktop'] as const) {
  test(`expanded shows the body on ${surface}`, async ($, on) => {
    on('state.get', () => withBody())
    const ui = await $.ui.mount({ ...BAND, surface })
    expect(await ui.find({ type: 'Text', text: /the full body/ })).toBeTruthy()
    await ui.unmount()
  })

  test(`minimised hides the body but keeps the answer button on ${surface}`, async ($, on) => {
    on('state.get', () => withBody(true))
    const ui = await $.ui.mount({ ...BAND, surface })
    expect(await ui.find({ type: 'Text', text: /the full body/ })).toBeFalsy()
    expect(await ui.find({ type: 'Button', key: 'ac1' })).toBeTruthy()
    await ui.unmount()
  })

  test(`toggle hides then shows the body on ${surface}`, async ($, on) => {
    let stored: unknown = withBody().value
    on('state.get', () => ({ value: stored }))
    on('state.set', (_$, e: any) => {
      stored = { value: e.value, version: 1 }
      return { value: undefined }
    })
    const ui = await $.ui.mount({ ...BAND, surface })
    await ui.press({ key: 'toggle' })
    await ui.unmount()
    // A later render (the next turn) reads the stored flag.
    const hidden = await $.ui.mount({ ...BAND, surface })
    expect(await hidden.find({ type: 'Text', text: /the full body/ })).toBeFalsy()
    await hidden.press({ key: 'toggle' })
    await hidden.unmount()
    const shown = await $.ui.mount({ ...BAND, surface })
    expect(await shown.find({ type: 'Text', text: /the full body/ })).toBeTruthy()
    await shown.unmount()
  })
}

const hasKey = (node: any, key: string): boolean =>
  !!node && typeof node === 'object' && (node.props?.key === key || (node.children ?? []).some((c: any) => hasKey(c, key)))

const stateWith = (items: object[], minimised?: boolean) => () => ({
  value: { value: { items, nextId: 9, unread: [], ...(minimised === undefined ? {} : { minimised }) }, version: 1 },
})

for (const surface of ['terminal', 'desktop'] as const) {
  test(`expanded moves the answer button out of the heading row onto the last body line on ${surface}`, async ($, on) => {
    on('state.get', stateWith([{ ...item('ac1', 'warning', 1), body: 'first\nlast' }]))
    const ui = await $.ui.mount({ ...BAND, surface })
    const root: any = await ui.find({ type: 'Box' })
    const heading = root.children[0]
    const rows = root.children[1].children
    expect(hasKey(heading, 'ac1')).toBe(false)
    expect(hasKey(heading, 'expand-ac1')).toBe(true)
    expect(hasKey(heading, 'toggle')).toBe(true)
    const last = rows.at(-1)
    expect(hasKey(last, 'ac1')).toBe(true)
    expect(last.props.justifyContent).toBe('space-between')
    expect(last.text ?? JSON.stringify(last)).toMatch(/last/)
    expect(rows.slice(0, -1).some((r: any) => hasKey(r, 'ac1'))).toBe(false)
    await ui.unmount()
  })

  test(`expanded instruction puts the answer button after the last Copy on ${surface}`, async ($, on) => {
    on('state.get', stateWith([{ ...item('ac1', 'instruction', 1), body: 'b', commands: ['ls', 'pwd'] }]))
    const ui = await $.ui.mount({ ...BAND, surface })
    const root: any = await ui.find({ type: 'Box' })
    const heading = root.children[0]
    const rows = root.children[1].children
    expect(hasKey(heading, 'ac1')).toBe(false)
    const last = rows.at(-1)
    expect(hasKey(last, 'copy-1')).toBe(true)
    expect(hasKey(last, 'ac1')).toBe(true)
    expect(rows.slice(0, -1).some((r: any) => hasKey(r, 'ac1'))).toBe(false)
    await ui.unmount()
  })

  test(`expanded with no body or commands gives the answer button its own row on ${surface}`, async ($, on) => {
    on('state.get', stateWith([item('ac1', 'fyi', 1)]))
    const ui = await $.ui.mount({ ...BAND, surface })
    const root: any = await ui.find({ type: 'Box' })
    const heading = root.children[0]
    const rows = root.children[1].children
    expect(hasKey(heading, 'ac1')).toBe(false)
    expect(rows).toHaveLength(1)
    expect(hasKey(rows[0], 'ac1')).toBe(true)
    await ui.unmount()
  })

  test(`minimised keeps the answer button in the heading row on ${surface}`, async ($, on) => {
    on('state.get', stateWith([{ ...item('ac1', 'warning', 1), body: 'x' }], true))
    const ui = await $.ui.mount({ ...BAND, surface })
    const root: any = await ui.find({ type: 'Box' })
    expect(hasKey(root.children[0], 'ac1')).toBe(true)
    expect(root.children).toHaveLength(1)
    await ui.unmount()
  })

  test(`chevron points up when minimised, down when expanded on ${surface}`, async ($, on) => {
    let minimised = true
    on('state.get', () => withBody(minimised))
    const min = await $.ui.mount({ ...BAND, surface })
    expect((await min.find({ type: 'Button', key: 'toggle' }))?.text).toBe('⌃')
    await min.unmount()
    minimised = false
    const open = await $.ui.mount({ ...BAND, surface })
    expect((await open.find({ type: 'Button', key: 'toggle' }))?.text).toBe('⌄')
    await open.unmount()
  })

  test(`Expand fills the prompt box instead of submitting on ${surface}`, async ($, on) => {
    const calls: string[] = []
    let fill: any
    on('state.get', () => withBody())
    on('prompt.read', () => ({ value: { text: '', cursor: 0 } }))
    on('prompt.fill', (_$, e: any) => {
      calls.push('fill')
      fill = e
      return { isFilled: true, text: e.text, cursor: e.text.length }
    })
    on('prompt.submit', () => {
      calls.push('submit')
      return { value: {} }
    })
    const ui = await $.ui.mount({ ...BAND, surface })
    await ui.press({ key: 'expand-ac1' })
    await ui.unmount()
    expect(calls).toEqual(['fill'])
    expect(fill.text).toMatch(/expand ac1 $/)
  })

  for (const type of ['decision', 'instruction', 'fyi', 'warning']) {
    test(`${type} item has an Expand button on ${surface}`, async ($, on) => {
      on('state.get', () => ({
        value: { value: { items: [item('ac1', type, 1)], nextId: 2, unread: [] }, version: 1 },
      }))
      const ui = await $.ui.mount({ ...BAND, surface })
      expect(await ui.find({ type: 'Button', key: 'expand-ac1' })).toBeTruthy()
      await ui.unmount()
    })
  }

  test(`instruction commands each get a Copy button on ${surface}`, async ($, on) => {
    on('state.get', () => ({
      value: {
        value: {
          items: [{ ...item('ac1', 'instruction', 1), commands: ['ls -la', 'pwd'] }],
          nextId: 2,
          unread: [],
        },
        version: 1,
      },
    }))
    const ui = await $.ui.mount({ ...BAND, surface })
    expect(await ui.find({ type: 'Button', key: 'copy-0' })).toBeTruthy()
    expect(await ui.find({ type: 'Button', key: 'copy-1' })).toBeTruthy()
    expect(await ui.find({ type: 'Button', key: 'copy-2' })).toBeFalsy()
    await ui.unmount()
  })

  test(`pressing Copy marks only that button Copied on ${surface}`, async ($, on) => {
    let copied: unknown = null
    on('state.get', (_$, e: any) =>
      e.key === 'copied'
        ? { value: { value: copied, version: 1 } }
        : {
            value: {
              value: { items: [{ ...item('ac1', 'instruction', 1), commands: ['ls -la', 'pwd'] }], nextId: 2, unread: [] },
              version: 1,
            },
          },
    )
    on('ui.copy', () => ({ value: undefined }))
    on('state.set', (_$, e: any) => {
      if (e.key === 'copied') copied = e.value
      return { value: undefined }
    })
    const ui = await $.ui.mount({ ...BAND, surface })
    await ui.press({ key: 'copy-0' })
    await ui.unmount()
    const after = await $.ui.mount({ ...BAND, surface })
    expect((await after.find({ type: 'Button', key: 'copy-0' }))?.text).toBe('Copied ✓')
    expect((await after.find({ type: 'Button', key: 'copy-1' }))?.text).toBe('Copy')
    await after.unmount()
  })

  test(`a Copied mark follows the command text, not its position on ${surface}`, async ($, on) => {
    on('state.get', (_$, e: any) =>
      e.key === 'copied'
        ? { value: { value: { id: 'ac1', command: 'ls -la', token: 1 }, version: 1 } }
        : {
            value: {
              value: { items: [{ ...item('ac1', 'instruction', 1), commands: ['pwd', 'ls -la'] }], nextId: 2, unread: [] },
              version: 1,
            },
          },
    )
    const ui = await $.ui.mount({ ...BAND, surface })
    expect((await ui.find({ type: 'Button', key: 'copy-0' }))?.text).toBe('Copy')
    expect((await ui.find({ type: 'Button', key: 'copy-1' }))?.text).toBe('Copied ✓')
    await ui.unmount()
  })
}

const done = (id: string, answeredAt: number, extra: object = {}) => ({
  ...item(id, 'fyi', 1), status: 'done', answer: 'ack', answeredAt, ...extra,
})

const histState = (items: object[], hist?: object) => (_$: unknown, e: any) =>
  e.key === 'history'
    ? { value: { value: hist ?? { open: false }, version: 1 } }
    : { value: { value: { items, nextId: 9, unread: [] }, version: 1 } }

for (const surface of ['terminal', 'desktop'] as const) {
  test(`with 0 open the band shows 0 open and a History button on ${surface}`, async ($, on) => {
    on('state.get', histState([done('ac1', 5)]))
    const ui = await $.ui.mount({ ...BAND, surface })
    expect(await ui.find({ type: 'Text', text: /0 open/ })).toBeTruthy()
    expect(await ui.find({ type: 'Button', key: 'history' })).toBeTruthy()
    await ui.unmount()
  })

  test(`no items at all draws nothing on ${surface}`, async ($, on) => {
    on('state.get', histState([]))
    const ui = await $.ui.mount({ ...BAND, surface })
    expect(await ui.find({ type: 'Button', key: 'history' })).toBeFalsy()
    await ui.unmount()
  })

  test(`History button is present beside the open item on ${surface}`, async ($, on) => {
    on('state.get', histState([item('ac2', 'fyi', 2), done('ac1', 5)]))
    const ui = await $.ui.mount({ ...BAND, surface })
    expect(await ui.find({ type: 'Button', key: 'history' })).toBeTruthy()
    expect(await ui.find({ type: 'Button', key: 'hist-ac1' })).toBeFalsy()
    await ui.unmount()
  })

  test(`history lists done items newest answered first on ${surface}`, async ($, on) => {
    on('state.get', histState([done('ac1', 5, { title: 'old' }), done('ac2', 9, { title: 'new' })], { open: true }))
    const ui = await $.ui.mount({ ...BAND, surface })
    expect((await ui.find({ type: 'Button', key: 'hist-ac2' }))?.text).toBe('FYI ac2 ack: new')
    expect((await ui.find({ type: 'Button', key: 'hist-ac1' }))?.text).toBe('FYI ac1 ack: old')
    await ui.unmount()
  })

  test(`an opened history item shows its card form with Reopen and Back on ${surface}`, async ($, on) => {
    on(
      'state.get',
      histState([done('ac1', 5, { title: 'old', body: 'the old body', type: 'instruction', commands: ['ls'] })], {
        open: true,
        itemId: 'ac1',
      }),
    )
    const ui = await $.ui.mount({ ...BAND, surface })
    expect(await ui.find({ type: 'Text', text: /the old body/ })).toBeTruthy()
    expect(await ui.find({ type: 'Text', text: /ls/ })).toBeTruthy()
    expect(await ui.find({ type: 'Button', key: 'reopen-ac1' })).toBeTruthy()
    expect(await ui.find({ type: 'Button', key: 'hist-back' })).toBeTruthy()
    await ui.unmount()
  })

  test(`an opened history item takes over the heading and hides the open item's answer on ${surface}`, async ($, on) => {
    on(
      'state.get',
      histState([item('ac2', 'decision', 2), done('ac1', 5, { title: 'old' })], { open: true, itemId: 'ac1' }),
    )
    const ui = await $.ui.mount({ ...BAND, surface })
    expect((await ui.find({ type: 'Text' }))?.text).toBe('history · FYI ac1 ack: old')
    expect(await ui.find({ type: 'Button', key: 'ac2' })).toBeFalsy()
    expect(await ui.find({ type: 'Button', key: 'expand-ac2' })).toBeFalsy()
    expect(await ui.find({ type: 'Button', key: 'reopen-ac1' })).toBeTruthy()
    await ui.unmount()
  })

  test(`Yes on a non-blocking decision submits at once; Ack on an fyi does not on ${surface}`, async ($, on) => {
    const submits: any[] = []
    let stored: any = { items: [item('ac1', 'decision', 1)], nextId: 2, unread: [] }
    on('state.get', () => ({ value: { value: stored, version: 1 } }))
    on('state.set', (_$, e: any) => {
      if (e.key === 'items') stored = e.value
      return { value: undefined }
    })
    on('prompt.submit', (_$, e: any) => {
      submits.push(e)
      return { text: e.text }
    })
    const ui = await $.ui.mount({ ...BAND, surface })
    await ui.press({ key: 'ac1' })
    await ui.unmount()
    expect(submits).toHaveLength(1)
    expect(submits[0].text).toBe('yes ac1')

    stored = { items: [item('ac2', 'fyi', 1)], nextId: 3, unread: [] }
    const ui2 = await $.ui.mount({ ...BAND, surface })
    await ui2.press({ key: 'ac2' })
    await ui2.unmount()
    expect(submits).toHaveLength(1)
    expect(stored.items[0]).toMatchObject({ status: 'done', answer: 'ack' })
  })

  test(`Reopen reopens the item and closes history without touching the prompt box on ${surface}`, async ($, on) => {
    const calls: string[] = []
    let fill: any
    let stored: any = { items: [done('ac1', 5)], nextId: 9, unread: [] }
    let hist: any = { open: true, itemId: 'ac1' }
    on('state.get', (_$, e: any) => ({ value: { value: e.key === 'history' ? hist : stored, version: 1 } }))
    on('state.set', (_$, e: any) => {
      if (e.key === 'history') hist = e.value
      else stored = e.value
      return { value: undefined }
    })
    on('prompt.read', () => ({ value: { text: '', cursor: 0 } }))
    on('prompt.fill', (_$, e: any) => {
      calls.push('fill')
      fill = e
      return { isFilled: true, text: e.text, cursor: e.text.length }
    })
    on('prompt.submit', () => {
      calls.push('submit')
      return { value: {} }
    })
    const ui = await $.ui.mount({ ...BAND, surface })
    await ui.press({ key: 'reopen-ac1' })
    await ui.unmount()
    expect(calls).toEqual([])
    expect(fill).toBeUndefined()
    expect(stored.unread).toEqual(['ac1 reopened'])
    expect(stored.items[0]).toMatchObject({ id: 'ac1', status: 'open' })
    expect(stored.focusId).toBe('ac1')
    expect(hist.open).toBe(false)
  })
}

test('a wrap_up with an ask leaves a decision on the card', async ($, on) => {
  let stored: any = { items: [], nextId: 1, unread: [] }
  on('state.get', () => ({ value: { value: stored, version: 1 } }))
  on('state.set', (_$, e: any) => {
    if (e.key === 'items') stored = e.value
    return { value: undefined }
  })
  on('tool.call', () => ({ result: {} }))
  const r: any = await $.tool.call({ tool: 'mcp__ccd_turn__wrap_up', recap: 'Did the thing', ask: 'Ship it?' } as any)
  expect(r.result).toEqual({})
  expect(stored.items.find((i: any) => i.type === 'decision')).toMatchObject({ title: 'Ship it?', body: 'Did the thing', status: 'open' })
})

test('a wrap_up without an ask leaves a Turn update fyi', async ($, on) => {
  let stored: any = { items: [], nextId: 1, unread: [] }
  on('state.get', () => ({ value: { value: stored, version: 1 } }))
  on('state.set', (_$, e: any) => {
    if (e.key === 'items') stored = e.value
    return { value: undefined }
  })
  on('tool.call', () => ({ result: {} }))
  await $.tool.call({ tool: 'mcp__ccd_turn__wrap_up', recap: 'Did the thing' } as any)
  expect(stored.items[0]).toMatchObject({ type: 'fyi', title: 'Turn update', body: 'Did the thing', status: 'open' })
})

for (const surface of ['terminal', 'desktop'] as const) {
  test(`an opened history body draws one Text per line on ${surface}`, async ($, on) => {
    on('state.get', histState([done('ac1', 5, { body: 'l1\nl2' })], { open: true, itemId: 'ac1' }))
    const ui = await $.ui.mount({ ...BAND, surface })
    expect(await ui.find({ type: 'Text', text: /^l1$/ })).toBeTruthy()
    expect(await ui.find({ type: 'Text', text: /^l2$/ })).toBeTruthy()
    await ui.unmount()
  })
}

test('card_answer marks an open item done without touching unread', async ($, on) => {
  let stored: any = { items: [item('ac1', 'decision', 1)], nextId: 2, unread: [] }
  on('state.get', () => ({ value: { value: stored, version: 1 } }))
  on('state.set', (_$, e: any) => {
    if (e.key === 'items') stored = e.value
    return { value: undefined }
  })
  const r: any = await $.tool.call({ tool: 'mcp__review-card__card_answer', id: 'ac1', note: 'in chat' } as any)
  expect(r.result).toMatch(/ac1/)
  expect(stored.items[0]).toMatchObject({ status: 'done', answer: 'yes', note: 'in chat' })
  expect(stored.unread).toEqual([])
})

test('card_answer denies an unknown or already-done id', async ($, on) => {
  const stored: any = { items: [done('ac1', 2)], nextId: 2, unread: [] }
  on('state.get', () => ({ value: { value: stored, version: 1 } }))
  const a: any = await $.tool.call({ tool: 'mcp__review-card__card_answer', id: 'ac9' } as any)
  const b: any = await $.tool.call({ tool: 'mcp__review-card__card_answer', id: 'ac1' } as any)
  expect(JSON.stringify(a)).toMatch(/unknown item ac9/)
  expect(JSON.stringify(b)).toMatch(/not open/)
})
