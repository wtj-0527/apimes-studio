import type { FileOpenWith } from '@/store/plugins/file-editors/file-open-with'

/** What right-clicking a file card adds to the chat menu. */
export type ChatFileCardMenu = {
  /** Saves another copy; null until there is one. */
  saveAs: (() => void) | null
  /** Read when the menu opens; null when there is nothing to choose between. */
  openWith: () => ChatFileOpenWith | null
}

export type ChatFileOpenWith = { openWith: FileOpenWith; pick: (choice: string) => void }

const menuByCard = new WeakMap<Element, ChatFileCardMenu>()

export function chatFileCardMenuRef(menu: ChatFileCardMenu) {
  return (card: HTMLElement | null): (() => void) | undefined => {
    if (!card) {
      return undefined
    }
    menuByCard.set(card, menu)
    return () => menuByCard.delete(card)
  }
}

export function chatFileCardMenuAt(element: Element): ChatFileCardMenu | null {
  const card = element.closest('[data-chat-file-card]')
  return (card && menuByCard.get(card)) ?? null
}
