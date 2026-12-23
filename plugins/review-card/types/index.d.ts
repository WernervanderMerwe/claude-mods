export type CardItemType = 'decision' | 'instruction' | 'fyi' | 'warning'

export type CardItem = {
  id: string
  type: CardItemType
  title: string
  body: string
  commands?: string[]
  blocking: boolean
  status: 'open' | 'done'
  answer?: 'yes' | 'ack' | 'done'
  createdAt: number
  answeredAt?: number
  note?: string
  turnUpdate?: true
  mirrored?: true
  last?: true
}

// `unread` is absent in state persisted by earlier versions; the store treats that as [].
export type CardState = { items: CardItem[]; nextId: number; unread: string[]; focusId?: string; focusForced?: boolean; minimised?: boolean }

export type CopiedMark = { id: string; command: string; token: number }
export type HistoryView = { open: boolean; itemId?: string }

declare module 'claude-code' {
  interface PluginState {
    'review-card': { items: CardState; copied: CopiedMark | null; history: HistoryView }
  }
}
