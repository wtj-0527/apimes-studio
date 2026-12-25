import { ipcMain, type WebContents } from 'electron'
import type { PetPicture, PetState } from '../../shared/pets/desktop-pet'
import { PET_SIZE_MIN, PET_SIZE_MAX } from '../../shared/pets/pet-types'
import { isFullTrustWindowSender, onAppWindowsChanged } from './app-window-registry'
export type Source = {
  sender: WebContents
  state: PetState
  picture?: PetPicture
  throttled: boolean
}
export function registerPetSources(
  sources: Map<WebContents, Source>,
  sync: () => void,
  disconnect: (sender: WebContents) => void
) {
  const observed = new WeakSet<WebContents>()
  function remove(sender: WebContents, detached = true): void {
    const source = sources.get(sender)
    if (!source) {
      return
    }
    if (detached) {
      disconnect(sender)
    }
    sources.delete(sender)
    if (!sender.isDestroyed()) {
      sender.setBackgroundThrottling(source.throttled)
    }
    sync()
  }
  onAppWindowsChanged(({ type, entry }) => {
    if (type === 'unregistered') {
      for (const sender of sources.keys()) {
        if (sender.id === entry.webContentsId) {
          remove(sender)
        }
      }
    }
  })
  ipcMain.on('pet:state', (event, state: PetState | null) => {
    const { sender } = event
    if (!isFullTrustWindowSender(sender) || event.senderFrame !== sender.mainFrame) {
      return
    }
    if (!state) {
      remove(sender, false)
      return
    }
    if (!Number.isInteger(state.size) || state.size < PET_SIZE_MIN || state.size > PET_SIZE_MAX) {
      return
    }
    const previous = sources.get(sender)
    sources.set(sender, {
      sender,
      state,
      picture: previous?.picture,
      throttled: previous?.throttled ?? sender.getBackgroundThrottling()
    })
    if (!previous) {
      sender.setBackgroundThrottling(false)
      if (!observed.has(sender)) {
        observed.add(sender)
        sender.once('destroyed', () => remove(sender))
        sender.on('render-process-gone', () => remove(sender))
        sender.on('did-start-navigation', (details) => {
          if (details.isMainFrame && !details.isSameDocument) {
            remove(sender)
          }
        })
      }
    }
    sync()
  })
  ipcMain.on('pet:picture', (event, picture: PetPicture) => {
    const source = sources.get(event.sender)
    if (
      !source ||
      event.senderFrame !== event.sender.mainFrame ||
      !picture?.image?.startsWith('data:image/')
    ) {
      return
    }
    source.picture = picture
    sync()
  })
}
