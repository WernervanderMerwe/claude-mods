import { describe, expect, test } from 'claude-code/testing'

import { dotFor } from './dot'
import { emptyState } from './store'

const item = (status: 'open' | 'done') => ({
  id: 'ac1', type: 'fyi' as const, title: 't', body: '', blocking: false, status, createdAt: 1,
})
const open = { ...emptyState(), items: [item('open')] }
const closed = { ...emptyState(), items: [item('done')] }

const unread = { tool: 'set_unread', args: { session_id: 'self', unread: true } }
const completed = { tool: 'mark_completed', args: { session_id: 'self' } }

describe('dotFor', () => {
  test('turn end: unread with open items, nothing without', () => {
    expect(dotFor({ on: 'turnEnd' }, open)).toEqual(unread)
    expect(dotFor({ on: 'turnEnd' }, closed)).toBeNull()
    expect(dotFor({ on: 'turnEnd' }, emptyState())).toBeNull()
  })

  test('the last answer marks completed; with items left it does nothing', () => {
    expect(dotFor({ on: 'answer', type: 'fyi' }, closed)).toEqual(completed)
    expect(dotFor({ on: 'answer', type: 'fyi' }, open)).toBeNull()
  })

  test('Yes on the last decision starts a turn, so nothing', () => {
    expect(dotFor({ on: 'answer', type: 'decision' }, closed)).toBeNull()
  })

  test('reopen sets unread', () => {
    expect(dotFor({ on: 'reopen' }, open)).toEqual(unread)
  })
})
