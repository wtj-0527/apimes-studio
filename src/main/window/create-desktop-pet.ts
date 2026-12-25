import { APIMES_PRODUCT_NAME } from '../../shared/branding/apimes-brand'
import { excludeFromWindowMenu } from './auxiliary-window'
import { CHAT_WIDTH } from '../../shared/pets/pet-chat'
import { desktopRendererHtmlPath } from './desktop-bundle-paths'
import { app, BrowserWindow } from 'electron'
import { join } from 'node:path'
import { resolveMainBundleDir } from '../worker-threads/worker-thread-entry-path'

function configurePetWindow(window: BrowserWindow): void {
  excludeFromWindowMenu(window)
  window.on('page-title-updated', (event) => event.preventDefault())
  if (process.platform === 'darwin') {
    window.setHiddenInMissionControl(true)
    window.setVisibleOnAllWorkspaces(true, {
      visibleOnFullScreen: false,
      skipTransformProcessType: true
    })
  }
}

export function createDesktopPet(size: number): BrowserWindow {
  const win = new BrowserWindow({
    title: APIMES_PRODUCT_NAME,
    width: size,
    height: size,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    focusable: false,
    skipTaskbar: true,
    resizable: false,
    fullscreenable: false,
    show: false,
    alwaysOnTop: true,
    webPreferences: {
      preload: join(resolveMainBundleDir(__dirname), 'desktop-pet-preload.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      partition: 'desktop-pet'
    }
  })

  win.setIgnoreMouseEvents(true, { forward: true })
  configurePetWindow(win)
  void win.loadURL(
    `data:text/html;charset=utf-8,${encodeURIComponent(
      `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:"><body style="margin:0;display:grid;place-items:center;height:100vh;overflow:hidden;cursor:grab"></body>`
    )}`
  )
  return win
}

export function createPetChat(height: number): BrowserWindow {
  const window = new BrowserWindow({
    title: APIMES_PRODUCT_NAME,
    width: CHAT_WIDTH,
    height,
    frame: false,
    show: false,
    transparent: true,
    hasShadow: false,
    resizable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    fullscreenable: false,
    acceptFirstMouse: true,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      partition: 'pet-chat',
      preload: join(resolveMainBundleDir(__dirname), 'pet-chat-preload.js')
    }
  })
  configurePetWindow(window)
  if (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) {
    void window.loadURL(`${process.env.ELECTRON_RENDERER_URL}/pet-chat.html`)
  } else {
    void window.loadFile(desktopRendererHtmlPath('pet-chat.html'))
  }
  return window
}
