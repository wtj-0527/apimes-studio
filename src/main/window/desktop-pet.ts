import { app, type BrowserWindow, ipcMain, powerMonitor, screen, type WebContents } from 'electron'
import { quitAttemptCoordinator } from './quit-attempt-coordinator'
import { createDesktopPet } from './create-desktop-pet'
import {
  acceptsPetInput,
  activePetSource,
  clampPet,
  desktopPetSupported,
  petDragged,
  type PetCommand,
  type PetPicture,
  type PetState,
  type Point
} from '../../shared/pets/desktop-pet'
import { PET_SIZE_MIN, PET_SIZE_MAX } from '../../shared/pets/pet-types'

import { isBackgroundLaunch } from './activation/foreground-activation-policy'
import { isFullTrustWindowSender, onAppWindowsChanged } from './app-window-registry'
import { openPetTarget, showPetMenu } from './desktop-pet-actions'
type Source = { state: PetState; picture?: PetPicture; throttled: boolean }
export function registerDesktopPet(): void {
  if (!desktopPetSupported(process.platform)) {
    return
  }
  const sources = new Map<WebContents, Source>()
  let pet: BrowserWindow | undefined
  let displayed: PetPicture | undefined
  let ready = false
  let locked = false
  let sleeping = false
  let quitting = false
  let drag: { start: Point; origin: Point; moved: boolean; last: number } | undefined
  function owner(): Source | undefined {
    return activePetSource(sources.values(), { locked, sleeping, quitting })
  }
  const observed = new WeakSet<WebContents>()
  function command(value: PetCommand): void {
    for (const [sender, source] of sources) {
      if (
        !sender.isDestroyed() &&
        (source === owner() || value === 'hide' || value === 'back' || typeof value === 'object')
      ) {
        sender.send('pet:command', value)
      }
    }
  }
  function close(): void {
    const old = pet
    pet = undefined
    ready = false
    displayed = undefined
    drag = undefined
    old?.destroy()
  }
  function place(point: Point, size: number): void {
    if (!pet) {
      return
    }
    const area = screen.getDisplayMatching({ ...point, width: size, height: size }).workArea
    pet.setBounds({ ...clampPet(point, size, area), width: size, height: size })
  }
  function sync(): void {
    const current = owner()
    if (!current) {
      close()
      return
    }
    const { state, picture } = current
    if (!picture) {
      return
    }
    const { size, animation, reduced, position } = state
    if (!pet) {
      const area = screen.getPrimaryDisplay().workArea
      const win = createDesktopPet(size)
      pet = win
      place(
        position ?? { x: area.x + area.width - size - 24, y: area.y + area.height - size - 24 },
        size
      )
      win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
      win.webContents.on('will-navigate', (event) => event.preventDefault())
      win.webContents.on('render-process-gone', () => {
        if (pet === win) {
          close()
          setTimeout(sync, 1000)
        }
      })
      win.on('closed', () => {
        if (pet === win) {
          pet = undefined
          ready = false
          displayed = undefined
        }
      })
    }
    if (!ready) {
      return
    }
    if (pet.getBounds().width !== size) {
      place(pet.getBounds(), size)
    }
    if (displayed !== picture) {
      displayed = picture
      pet.webContents.send('pet:media', picture)
    }
    pet.webContents.send('pet:motion', { size, animation, reduced })
  }
  function remove(sender: WebContents): void {
    const source = sources.get(sender)
    if (!source) {
      return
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
      remove(sender)
      return
    }
    if (!Number.isInteger(state.size) || state.size < PET_SIZE_MIN || state.size > PET_SIZE_MAX) {
      return
    }
    const previous = sources.get(sender)
    sources.set(sender, {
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
  ipcMain.on('pet:input', (event, action: unknown) => {
    const state = owner()?.state
    if (
      !pet ||
      !state ||
      !acceptsPetInput(event.sender, pet.webContents, event.senderFrame === event.sender.mainFrame)
    ) {
      return
    }
    const cursor = screen.getCursorScreenPoint()
    switch (action) {
      case 'ready':
        ready = true
        displayed = undefined
        sync()
        break
      case 'painted':
        if (!pet.isVisible() && !isBackgroundLaunch()) {
          pet.showInactive()
        }
        break
      case 'hover':
      case 'idle':
        if (!drag) {
          pet.setIgnoreMouseEvents(action === 'idle', { forward: true })
          command(action)
        }
        break
      case 'down':
        drag = { start: cursor, origin: pet.getBounds(), last: cursor.x, moved: false }
        break
      case 'move':
      case 'up':
        if (!drag) {
          break
        }
        if (drag.moved || petDragged(drag.start, cursor)) {
          if (!drag.moved) {
            command('drag')
          }
          drag.moved = true
          if (Math.abs(cursor.x - drag.last) >= 4) {
            command(cursor.x > drag.last ? 'right' : 'left')
            drag.last = cursor.x
          }
          place(
            {
              x: drag.origin.x + cursor.x - drag.start.x,
              y: drag.origin.y + cursor.y - drag.start.y
            },
            state.size
          )
        }
        if (action === 'up') {
          const moved = drag.moved
          drag = undefined
          command('idle')
          if (moved) {
            const { x, y } = pet.getBounds()
            for (const source of sources.values()) {
              source.state.position = { x, y }
            }
            command({ position: { x, y } })
          } else if (!isBackgroundLaunch()) {
            openPetTarget(state)
          }
        }
        break
      case 'cancel':
        drag = undefined
        command('idle')
        break
      case 'menu':
        if (isBackgroundLaunch()) {
          break
        }
        showPetMenu(pet, state, command)
    }
  })
  const restore = (): void => {
    if (pet) {
      place(pet.getBounds(), pet.getBounds().width)
    }
  }
  screen.on('display-removed', restore)
  screen.on('display-metrics-changed', restore)
  powerMonitor.on('lock-screen', () => {
    locked = true
    sync()
  })
  powerMonitor.on('unlock-screen', () => {
    locked = false
    sync()
  })
  powerMonitor.on('suspend', () => {
    sleeping = true
    sync()
  })
  powerMonitor.on('resume', () => {
    sleeping = false
    sync()
  })
  quitAttemptCoordinator.registerParticipant({
    onQuitAttemptAborted: () => {
      quitting = false
      sync()
    }
  })
  app.on('before-quit', (event) => {
    if (event.defaultPrevented) {
      return
    }
    quitting = true
    sync()
  })
  app.on('child-process-gone', (_, details) => {
    if (details.type === 'GPU' && pet) {
      close()
      setTimeout(sync, 1000)
    }
  })
}
