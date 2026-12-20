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
    expect((await ui.find({ type: 'Text' }))?.text).toMatch(/ac4: warning item/)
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
