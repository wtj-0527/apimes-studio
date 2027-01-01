import type { NativeChatAttachmentPreviewMenuAction } from './use-native-chat-attachment-preview-actions'
import type { FileOpenWith } from '@/store/plugins/file-editors/file-open-with'

/** What a file card's "⋯" and a right-click on it offer; null for what can't be done now. */
export type ChatFileCardMenu = {
  /** Saves the newest version in Downloads. */
  download: () => void
  /** Opens the copy saved on this computer, once it holds the newest version. */
  openSaved: (() => void) | null
  /** Asks where to save a copy; a browser has its own way. */
  saveAs: (() => void) | null
  showFolder: (() => void) | null
  /** Read when the menu opens; null when there is nothing to choose between. */
  openWith: () => ChatFileOpenWith | null
  versions: (() => void) | null
  /** The browsers that can open a page; a right-click lists them with the file's link. */
  browsers?: (() => NativeChatAttachmentPreviewMenuAction[]) | undefined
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
