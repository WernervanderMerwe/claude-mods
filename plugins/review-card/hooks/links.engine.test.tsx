import { expect, test } from 'claude-code/testing'

const item = (body: string, status = 'open') => ({
  id: 'ac1', type: 'instruction', title: 'see https://title.example', body,
  commands: ['curl https://cmd.example'], blocking: false, status, createdAt: 1,
})

const BAND = {
  plugin: 'review-card',
  component: 'AbovePrompt',
  props: { hasSurvey: false, isCollapsed: false, isWorking: false },
} as const

const world = (on: any, items: object[], history: object = { open: false }) =>
  on('state.get', (_$: unknown, e: any) => ({
    value: { value: e.key === 'history' ? history : e.key === 'items' ? { items, nextId: 2, unread: [] } : null, version: 1 },
  }))

for (const surface of ['terminal', 'desktop'] as const) {
  test(`a URL in the body draws a Link with the text around it on ${surface}`, async ($, on) => {
    world(on, [item('go to https://a.example/x.\nplain')])
    const ui = await $.ui.mount({ ...BAND, surface })
    const links = await ui.findAll({ type: 'Link' })
    // Only the body: the heading title and the command stay plain.
    expect(links.map(l => l.props.href)).toEqual(['https://a.example/x'])
    expect(await ui.find({ type: 'Text', text: /^go to https:\/\/a\.example\/x\.$/ })).toBeTruthy()
    await ui.unmount()
  })

  test(`an opened history item draws its links on ${surface}`, async ($, on) => {
    world(on, [item('[docs](https://a.example/d) here', 'done')], { open: true, itemId: 'ac1' })
    const ui = await $.ui.mount({ ...BAND, surface })
    const links = await ui.findAll({ type: 'Link' })
    expect(links.map(l => [l.props.href, l.text])).toEqual([['https://a.example/d', 'docs']])
    expect(await ui.find({ type: 'Text', text: /^docs here$/ })).toBeTruthy()
    await ui.unmount()
  })
}
