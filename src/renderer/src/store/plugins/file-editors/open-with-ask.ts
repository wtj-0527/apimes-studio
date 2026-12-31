import { create } from 'zustand'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import {
  currentFileOpenWith,
  fileOpenTarget,
  loadFileOpenWith,
  pluginListPending,
  type FileOpenWith
} from './file-open-with'
import { setOpenFileQuestion } from './open-file-question'

/** Where the menu opens, and what gets the keyboard back when it closes. */
export type OpenWithAnchor = {
  getBoundingClientRect: () => Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom'>
  focus: (options?: FocusOptions) => void
}

type OpenWithAsk = {
  id: number
  openWith: FileOpenWith
  anchor: OpenWithAnchor
  /** The picked editor, `source` or the default app; null when the user backs out. */
  answer: (choice: string | null) => void
}

/** Questions waiting for the user, shown one at a time by `OpenWithAskHost`. */
export const useOpenWithAskStore = create<{ asks: readonly OpenWithAsk[] }>()(() => ({ asks: [] }))

let nextId = 0
let pointer: { x: number; y: number } | null = null
if (typeof window !== 'undefined') {
  window.addEventListener?.(
    'pointerdown',
    ({ clientX: x, clientY: y }) => {
      pointer = { x, y }
    },
    { capture: true, passive: true }
  )
  window.addEventListener?.('keydown', () => (pointer = null), { capture: true, passive: true })
}

const pointRect = (x: number, y: number) => ({ left: x, right: x, top: y, bottom: y })

/** The last press, or for the keyboard the focused element. Taken when the user opens the file. */
export function openWithAnchorHere(): OpenWithAnchor {
  // Stores also run without a page, in tests.
  const page = typeof document === 'undefined' ? null : document
  const focused = page?.activeElement
  const rect = pointer
    ? pointRect(pointer.x, pointer.y)
    : focused && focused !== page?.body
      ? focused.getBoundingClientRect()
      : pointRect(globalThis.innerWidth / 2, globalThis.innerHeight / 3)
  return {
    getBoundingClientRect: () => rect,
    focus: (options) => {
      if (focused instanceof HTMLElement && focused.isConnected) {
        focused.focus(options)
      }
    }
  }
}

/** Asks what opens the file when several plugins can; undefined when there is nothing to ask. */
export function askOpenWith(
  filePath: string,
  readOnly: boolean,
  anchor?: OpenWithAnchor
): Promise<string | null | undefined> | undefined {
  if (isWebClientLocation()) {
    return undefined
  }
  const ask = (
    openWith: FileOpenWith | null,
    at: OpenWithAnchor
  ): Promise<string | null> | undefined => {
    if (!openWith || fileOpenTarget(openWith) !== 'ask') {
      return undefined
    }
    return new Promise((resolve) => {
      const asked: OpenWithAsk = {
        id: (nextId += 1),
        openWith,
        anchor: at,
        answer: (choice) => {
          useOpenWithAskStore.setState(({ asks }) => ({
            asks: asks.filter((waiting) => waiting !== asked)
          }))
          resolve(choice)
        }
      }
      useOpenWithAskStore.setState(({ asks }) => ({ asks: [...asks, asked] }))
    })
  }
  if (!pluginListPending()) {
    const openWith = currentFileOpenWith(filePath, readOnly)
    return fileOpenTarget(openWith) === 'ask'
      ? ask(openWith, anchor ?? openWithAnchorHere())
      : undefined
  }
  const at = anchor ?? openWithAnchorHere()
  return loadFileOpenWith(filePath, readOnly)
    .catch(() => null)
    .then((openWith) => ask(openWith, at))
}

setOpenFileQuestion(askOpenWith)
