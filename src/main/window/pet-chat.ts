import { type BrowserWindow, ipcMain, screen, shell, type WebContents } from 'electron'
import { createPetChat } from './create-desktop-pet'
import { randomUUID } from 'node:crypto'
import { isBackgroundLaunch } from './activation/foreground-activation-policy'
import { openPetTarget } from './desktop-pet-actions'
import type { PetState } from '../../shared/pets/desktop-pet'
import {
  allowedReply,
  chatBounds,
  type ChatMemory,
  type Reply,
  type PetChatBridge
} from '../../shared/pets/pet-chat'
import { chatPaneKeySessionId } from '../../shared/agent-session/view/chat-pane-address'

type Result = Awaited<ReturnType<PetChatBridge['send']>>
export function registerPetChat(getPet: () => BrowserWindow | undefined, changed: () => void) {
  let win: BrowserWindow | undefined
  let source: WebContents | undefined
  let state: PetState | undefined
  let expanded = false,
    ready = false,
    unread = false,
    height = 160
  let seen = new Map<string, string>()
  let pending: { id: string; finish: (result: Result) => void } | undefined
  let memory: ChatMemory | undefined
  let releaseTimer: ReturnType<typeof setTimeout> | undefined
  let offline = false
  let watching: string | undefined
  function watch(paneKey?: string) {
    if (watching === paneKey) {
      return
    }
    watching = paneKey
    if (source && !source.isDestroyed() && !offline) {
      source.send('pet:command', { watch: paneKey })
    }
  }
  function release() {
    clearTimeout(releaseTimer)
    const old = win
    win = undefined
    ready = false
    old?.destroy()
  }
  ipcMain.on('pet-chat:memory', (event, value: ChatMemory) => {
    if (
      event.sender === win?.webContents &&
      event.senderFrame === event.sender.mainFrame &&
      !expanded
    ) {
      memory = value
    }
  })
  function disconnect(sender: WebContents) {
    if (sender === source && (expanded || win || memory)) {
      offline = true
      watch()
      pending?.finish('unavailable')
      publish()
    }
  }
  function place() {
    const pet = getPet()?.getBounds()
    if (win && pet && expanded) {
      win.setBounds(chatBounds(pet, screen.getDisplayMatching(pet).workArea, height))
    }
  }
  function publish(restore = false) {
    if (ready && state?.chat && expanded) {
      win?.webContents.send('pet-chat:data', {
        ...state.chat,
        offline,
        memory: restore ? memory : undefined
      })
    }
  }
  function close() {
    expanded = false
    watch()
    win?.webContents.send('pet-chat:collapse')
    win?.hide()
    releaseTimer = setTimeout(release, 5 * 60 * 1000)
    changed()
  }
  function destroy() {
    watch()
    pending?.finish('unavailable')
    release()
    memory = undefined
    expanded = ready = unread = false
    offline = false
    seen.clear()
    source = undefined
    state = undefined
  }
  function sync(
    sender: WebContents,
    next: PetState,
    sources: ReadonlyMap<WebContents, { state: PetState }>
  ) {
    const pinned = source && sources.get(source)
    if (source && pinned && (expanded || memory)) {
      sender = source
      next = pinned.state
    }
    if (offline && source === sender && !next.chat) {
      return
    }
    if (source !== sender || !next.chat) {
      destroy()
    }
    if (!next.chat) {
      return
    }
    offline = false
    source = sender
    if (state?.chat !== next.chat) {
      const current = new Map<string, string>()
      for (const r of next.chat.rows) {
        current.set(r.paneKey, r.preview)
        if (!expanded && state && r.preview && seen.get(r.paneKey) !== r.preview) {
          unread = true
        }
      }
      seen = current
      state = next
      publish()
    }
  }
  function toggle() {
    if (expanded) {
      close()
      return
    }
    if (!state?.chat || isBackgroundLaunch()) {
      return
    }
    clearTimeout(releaseTimer)
    expanded = true
    unread = false
    if (!win) {
      const window = createPetChat(height)
      win = window
      window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
      window.webContents.on('will-navigate', (e) => e.preventDefault())
      window.webContents.on('render-process-gone', () => {
        if (win === window) {
          destroy()
          changed()
        }
      })
      window.on('closed', () => {
        if (win === window) {
          watch()
          win = undefined
          ready = false
          expanded = false
          changed()
        }
      })
    }
    place()
    publish()
    if (ready) {
      win.showInactive()
    }
    changed()
  }
  function trusted(e: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent) {
    return (
      e.sender === win?.webContents &&
      e.senderFrame === e.sender.mainFrame &&
      expanded &&
      !isBackgroundLaunch()
    )
  }
  ipcMain.on('pet-chat:action', (e, name: unknown, value: unknown) => {
    if (e.sender !== win?.webContents || e.senderFrame !== e.sender.mainFrame) {
      return
    }
    if (name === 'ready') {
      ready = true
      publish(true)
      return
    }
    if (!trusted(e) || !state?.chat) {
      return
    }
    if (name === 'close') {
      close()
    }
    if (name === 'resize' && typeof value === 'number' && Number.isFinite(value)) {
      height = value
      place()
      if (!win?.isVisible()) {
        win?.showInactive()
      }
    }
    if (
      name === 'watch' &&
      typeof value === 'string' &&
      (!value || state.chat.rows.some((row) => row.paneKey === value))
    ) {
      watch(value || undefined)
    }
    if (name === 'open' && !offline) {
      const row = state.chat.rows.find((r) => r.paneKey === value)
      if (row) {
        openPetTarget({
          ...state,
          target: { worktreeId: row.worktreeId, paneKey: row.paneKey, since: row.updated }
        })
      }
    }
    if (
      name === 'link' &&
      typeof value === 'string' &&
      value.length <= 4096 &&
      URL.canParse(value)
    ) {
      const url = new URL(value)
      if (['https:', 'http:'].includes(url.protocol)) {
        void shell.openExternal(url.href).catch(() => {})
      }
    }
  })
  ipcMain.handle('pet-chat:send', (e, reply: Reply): Result | Promise<Result> => {
    if (
      !trusted(e) ||
      offline ||
      pending ||
      !state?.chat ||
      !source ||
      source.isDestroyed() ||
      source.isLoadingMainFrame()
    ) {
      return 'unavailable'
    }
    const row = allowedReply(state.chat.rows, reply)
    if (!row || watching !== row.paneKey || !chatPaneKeySessionId(row.paneKey)) {
      return 'failed'
    }
    const id = randomUUID()
    const sender = source
    return new Promise<Result>((resolve) => {
      const timer = setTimeout(() => pending?.finish('unconfirmed'), 120000)
      pending = {
        id,
        finish(result) {
          clearTimeout(timer)
          pending = undefined
          resolve(result)
        }
      }
      sender.send('pet:command', {
        reply: { paneKey: row.paneKey, text: reply.text },
        worktreeId: row.worktreeId,
        id
      })
    })
  })
  ipcMain.on('pet:result', (e, id: unknown, result: Result) => {
    if (
      e.sender === source &&
      e.senderFrame === e.sender.mainFrame &&
      pending &&
      pending.id === id
    ) {
      pending.finish(result)
    }
  })
  return {
    disconnect,
    disconnected: () => offline,
    toggle,
    sync,
    destroy,
    place,
    expanded: () => expanded,
    unread: () => unread
  }
}
