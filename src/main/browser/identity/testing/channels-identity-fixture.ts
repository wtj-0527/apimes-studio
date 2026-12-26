import { once } from 'node:events'
import { app, BrowserWindow, session } from 'electron'
import { APIMES_PRODUCT_NAME } from '../../../../shared/branding/apimes-brand'
import { applyBackgroundActivationPolicy } from '../../../window/activation/foreground-activation-policy'
import { writeElectronFixtureResult } from '../../electron-fixtures/electron-fixture-result'
import { BrowserManager } from '../../guest-lifecycle/manager/browser-manager'
import { initializeBrowserProcessUserAgent } from '../browser-process-user-agent'
import { resolveBrowserTabIdentity } from '../browser-tab-identity'
import { installBrowserSessionUserAgentPolicy } from '../requests/browser-session-ua'

async function run(): Promise<void> {
  applyBackgroundActivationPolicy()
  const processIdentity = initializeBrowserProcessUserAgent('native')
  await app.whenReady()
  const manager = new BrowserManager()
  const isolated = session.fromPartition('channels-test')
  installBrowserSessionUserAgentPolicy(isolated, (request) =>
    manager.resolveBrowserGuestRequestUserAgent(request)
  )
  isolated.protocol.handle(
    'https',
    () => new Response('<!doctype html>', { headers: { 'Content-Type': 'text/html' } })
  )
  function tab(): BrowserWindow {
    const window = new BrowserWindow({
      title: APIMES_PRODUCT_NAME,
      show: false,
      webPreferences: { session: isolated, offscreen: true, sandbox: true }
    })
    const id = window.webContents.id
    manager.registerOffscreenGuest({ browserPageId: `page-${id}`, webContentsId: id })
    return window
  }
  const url = 'https://channels.weixin.qq.com/platform'
  const first = tab()
  const second = tab()
  const hasElectron = (window: BrowserWindow): Promise<boolean> =>
    window.webContents.executeJavaScript('navigator.userAgent.includes("Electron/")')
  await first.loadURL(url)
  const initial = await hasElectron(first)
  const loaded = once(first.webContents, 'did-finish-load')
  first.reload()
  await loaded
  const refreshed = await hasElectron(first)
  await second.loadURL(url)
  await first.loadURL('https://sub.channels.weixin.qq.com/')
  const subdomain = await hasElectron(first)
  await first.loadURL('https://channels.weixin.qq.com.example.org/')
  const lookalike = await hasElectron(first)
  await first.loadURL('https://open.weixin.qq.com/')
  await writeElectronFixtureResult({
    initial,
    refreshed,
    subdomain,
    lookalike,
    left: await hasElectron(first),
    otherTab: await hasElectron(second),
    mobile: resolveBrowserTabIdentity({ url, mobile: true, processIdentity }).kind
  })
  app.exit(0)
}

run().catch((error: unknown) => {
  process.stderr.write(String(error))
  app.exit(1)
})
