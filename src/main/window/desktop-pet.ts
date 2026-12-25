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
  type Point
} from '../../shared/pets/desktop-pet'
import { registerPetSources, type Source } from './desktop-pet-sources'
import { isBackgroundLaunch } from './activation/foreground-activation-policy'
import { openPetTarget, showPetMenu } from './desktop-pet-actions'
import { registerPetChat } from './pet-chat'
import { dockSide, petClick, type Side } from '../../shared/pets/pet-chat'

export function registerDesktopPet(): void {
  if (!desktopPetSupported(process.platform)) {
    return
  }
  const sources = new Map<WebContents, Source>()
  let pet: BrowserWindow | undefined
  let side: Side | undefined
  let hover = false
  let click: { point: Point; timer: ReturnType<typeof setTimeout> } | undefined
  const chat = registerPetChat(() => pet, motion)
  function motion() {
    const state = owner()?.state
    if (ready && state) {
      pet?.webContents.send('pet:motion', {
        size: state.size,
        animation: state.animation,
        reduced: state.reduced,
        side,
        hidden: !!side && !hover && !drag && !chat.expanded(),
        unread: chat.unread(),
        color: state.chat?.labels.dot
      })
    }
  }
  function cancelClick() {
    clearTimeout(click?.timer)
    click = undefined
  }
  function dock() {
    if (!pet) {
      return
    }
    const rect = pet.getBounds()
    side = dockSide(rect, screen.getDisplayMatching(rect), screen.getAllDisplays())
    const position = { x: rect.x, y: rect.y, side }
    for (const source of sources.values()) {
      source.state.position = position
    }
    command({ position })
    motion()
  }
  let displayed: PetPicture | undefined
  let ready = false
  let locked = false
  let sleeping = false
  let quitting = false
  let drag: { start: Point; origin: Point; moved: boolean; last: number } | undefined
  function owner(): Source | undefined {
    return activePetSource(sources.values(), { locked, sleeping, quitting })
  }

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
    if (locked || sleeping || quitting || !chat.disconnected()) {
      chat.destroy()
    }
    cancelClick()
    hover = false
    side = undefined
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
    const x = side === 'left' ? area.x : side === 'right' ? area.x + area.width - size : point.x
    pet.setBounds({ ...clampPet({ x, y: point.y }, size, area), width: size, height: size })
    chat.place()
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
    const { size, position } = state
    chat.sync(current.sender, state, sources)
    if (!pet) {
      const area = screen.getPrimaryDisplay().workArea
      const win = createDesktopPet(size)
      pet = win
      side = position?.side
      place(
        position ?? { x: area.x + area.width - size - 24, y: area.y + area.height - size - 24 },
        size
      )
      if (side) {
        dock()
      }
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
          close()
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
    motion()
  }
  registerPetSources(sources, sync, (sender) => chat.disconnect(sender))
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
          hover = action === 'hover'
          motion()
          pet.setIgnoreMouseEvents(action === 'idle', { forward: true })
          command(action)
        }
        break
      case 'down':
        clearTimeout(click?.timer)
        drag = { start: cursor, origin: pet.getBounds(), last: cursor.x, moved: false }
        break
      case 'move':
      case 'up':
        if (!drag) {
          break
        }
        if (drag.moved || petDragged(drag.start, cursor)) {
          if (!drag.moved) {
            side = undefined
            cancelClick()
            motion()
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
          const intent = petClick(click?.point, cursor, moved)
          cancelClick()
          if (intent === 'drag') {
            hover = false
            dock()
          } else if (!isBackgroundLaunch()) {
            if (intent === 'double') {
              openPetTarget(state)
            } else {
              click = {
                point: cursor,
                timer: setTimeout(() => {
                  click = undefined
                  chat.toggle()
                }, 400)
              }
            }
          }
        }
        break
      case 'cancel':
        cancelClick()
        drag = undefined
        command('idle')
        break
      case 'menu':
        cancelClick()
        if (isBackgroundLaunch()) {
          break
        }
        showPetMenu(pet, state, command)
    }
  })
  const restore = (): void => {
    if (pet) {
      place(pet.getBounds(), pet.getBounds().width)
      if (side) {
        dock()
      }
    }
  }
  screen.on('display-added', restore)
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
