import { BrowserWindow } from 'electron'
import { join } from 'node:path'
import { resolveMainBundleDir } from '../worker-threads/worker-thread-entry-path'
export function createDesktopPet(size: number): BrowserWindow {
  const win = new BrowserWindow({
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
  if (process.platform === 'darwin') {
    win.setHiddenInMissionControl(true)
    win.setVisibleOnAllWorkspaces(true, {
      visibleOnFullScreen: false,
      skipTransformProcessType: true
    })
  }
  void win.loadURL(
    `data:text/html;charset=utf-8,${encodeURIComponent(
      `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:"><body style="margin:0;display:grid;place-items:center;height:100vh;overflow:hidden;cursor:grab"></body>`
    )}`
  )
  return win
}
