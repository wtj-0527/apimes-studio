const saveAsByCard = new WeakMap<Element, () => void>()

/** A card's ref: right-clicking inside it offers to save another copy. */
export function chatFileSaveAsRef(saveAs: () => void) {
  return (card: HTMLElement | null): (() => void) | undefined => {
    if (!card) {
      return undefined
    }
    saveAsByCard.set(card, saveAs)
    return () => saveAsByCard.delete(card)
  }
}

export function chatFileSaveAsAt(element: Element): (() => void) | null {
  const card = element.closest('[data-chat-file-save-as]')
  return (card && saveAsByCard.get(card)) ?? null
}
