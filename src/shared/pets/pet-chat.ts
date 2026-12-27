import type { BotMascotId } from '../bot-avatar'
import type { BotAvatarOutfit } from '../bots/avatars/bot-avatar-outfit'
import type { Point } from './desktop-pet'

export type Side = 'left' | 'right'
type Rect = Point & { width: number; height: number }
type DisplayArea = { bounds: Rect; workArea: Rect }

export function dockSide(
  pet: Rect,
  display: DisplayArea,
  screens: DisplayArea[]
): Side | undefined {
  const a = display.workArea
  const left = pet.x <= a.x
  if (!left && pet.x + pet.width < a.x + a.width) {
    return
  }
  const b = display.bounds
  const seam = left ? b.x : b.x + b.width
  if (
    screens.some(
      ({ bounds: r }) =>
        (left ? r.x + r.width === seam : r.x === seam) &&
        r.y < pet.y + pet.height &&
        r.y + r.height > pet.y
    )
  ) {
    return
  }
  return left ? 'left' : 'right'
}

export const CHAT_PADDING = 8
export const CHAT_WIDTH = 340 + 2 * CHAT_PADDING
const CHAT_GAP = 12 - CHAT_PADDING
export function chatBounds(pet: Rect, a: Rect, requested: number): Rect {
  const width = Math.min(CHAT_WIDTH, a.width),
    height = Math.min(420 + 2 * CHAT_PADDING, a.height, Math.max(96, Math.ceil(requested)))
  const right = pet.x + pet.width / 2 < a.x + a.width / 2
  return {
    width,
    height,
    x: Math.max(
      a.x,
      Math.min(
        a.x + a.width - width,
        right ? pet.x + pet.width + CHAT_GAP : pet.x - width - CHAT_GAP
      )
    ),
    y: Math.round(
      Math.max(a.y, Math.min(a.y + a.height - height, pet.y + (pet.height - height) / 2))
    )
  }
}

export type ChatRow = {
  paneKey: string
  worktreeId: string
  title: string
  updated: number
  waiting: boolean
  writable: boolean
  working: boolean
  text: string
  preview: string
  avatar?: string
  avatarSrc?: string
  mascot?: { id: BotMascotId; color?: string | null; outfit: BotAvatarOutfit | null }
}
export type ChatMemory = {
  drafts: Record<string, { text: string; errorKey?: string }>
}
export type ChatData = {
  typography?: Record<string, string>
  memory?: ChatMemory
  offline?: boolean
  rows: ChatRow[]
  dark: boolean
  labels: Record<string, string>
}
export type Reply = { paneKey: string; text: string }
export type PetChatBridge = {
  remember: (memory: ChatMemory) => void
  listen: (fn: (data: ChatData, opening: boolean) => void) => void
  send: (reply: Reply) => Promise<'sent' | 'failed' | 'unavailable' | 'unconfirmed'>
  action: (name: 'watch' | 'close' | 'open' | 'resize' | 'link', value?: number | string) => void
}
export function allowedReply(rows: ChatRow[], reply: Reply): ChatRow | undefined {
  if (
    typeof reply?.text !== 'string' ||
    !reply.text.trim() ||
    reply.text.length > 32000 ||
    /^\s*[/@]/.test(reply.text)
  ) {
    return
  }
  return rows.find((r) => r.paneKey === reply.paneKey && r.writable && !r.waiting)
}
export function createChatSelection() {
  let current: string | undefined
  return {
    open() {
      current = undefined
    },
    choose(paneKey: string) {
      current = paneKey
    },
    update(rows: ChatRow[]) {
      let row = rows.find((r) => r.paneKey === current)
      if (!row) {
        row = rows.find((r) => r.waiting) ?? rows[0]
        current = row?.paneKey
      }
      return {
        row,
        otherWaiting: rows.some((r) => r.waiting && r.paneKey !== current)
      }
    }
  }
}
export function submitKey(
  e: Pick<KeyboardEvent, 'key' | 'isComposing' | 'keyCode' | 'shiftKey'>
): boolean {
  return e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229
}
export function petClick(pending: Point | undefined, cursor: Point, moved: boolean) {
  if (moved) {
    return 'drag'
  }
  return pending && Math.hypot(pending.x - cursor.x, pending.y - cursor.y) < 5 ? 'double' : 'single'
}

export function petHasNewReply(
  row: Pick<ChatRow, 'paneKey' | 'preview'>,
  seen: ReadonlyMap<string, string>
): boolean {
  return !!row.preview && seen.get(row.paneKey) !== row.preview
}
