import { createServer } from 'node:http'
import { app, BrowserWindow, type WebFrameMain } from 'electron'
import { buildNativeChatPageHost } from '#shared/native-chat/visuals/native-chat-page-document'
import { writeElectronFixtureResult } from '../../../browser/electron-fixtures/electron-fixture-result'
import { applyBackgroundActivationPolicy } from '../../activation/foreground-activation-policy'
import { registerHostFrameNavigationGuard } from '../host-frame-navigation-guard'

const DESIGN = (title: string): string => `<!doctype html><html><head><title>稿</title></head>
<body><h1>${title}</h1><button onclick="document.querySelector('h1').textContent = '第二页'">下一页</button>
<script>localStorage.setItem('seen', '1'); document.body.dataset.ready = localStorage.getItem('seen')</script></body></html>`

// Each escape is tried on its own document, since a navigation that got through would end the rest.
const REACHES = `(async () => {
  const tried = (run) => { try { return String(run()) } catch (error) { return error.name } }
  const child = document.body.appendChild(document.createElement('iframe'))
  return {
    hostDocument: tried(() => top.document.title),
    hostApi: tried(() => top.api),
    origin: origin,
    popup: tried(() => window.open('OUTSIDE/open')),
    childWindow: tried(() => child.contentWindow.open),
    fetched: await fetch('OUTSIDE/fetch').then(() => 'loaded', (error) => error.name),
    image: await new Promise((resolve) => {
      const image = new Image()
      image.onload = () => resolve('loaded')
      image.onerror = () => resolve('refused')
      image.src = 'OUTSIDE/image'
    })
  }
})()`
const LEAVES = [
  "top.location = 'OUTSIDE/top'",
  "location.href = 'OUTSIDE/self'",
  `document.head.append(Object.assign(document.createElement('meta'), { httpEquiv: 'refresh', content: '0;url=OUTSIDE/meta' }))`,
  `document.body.append(Object.assign(document.createElement('form'), { action: 'OUTSIDE/form' })); document.forms[0].submit()`
]

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

async function pageFrame(window: BrowserWindow): Promise<WebFrameMain> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const frame = window.webContents.mainFrame.frames[0]?.frames[0]
    const ready = await frame?.executeJavaScript('document.body?.dataset.ready').catch(() => null)
    if (frame && ready === '1') {
      return frame
    }
    await pause(25)
  }
  throw new Error('The page never ran')
}

async function run(): Promise<void> {
  app.on('window-all-closed', () => {})
  applyBackgroundActivationPolicy()
  await app.whenReady()
  const requests: string[] = []
  const server = createServer((request, response) => {
    requests.push(request.url ?? '')
    response.setHeader('Access-Control-Allow-Origin', '*')
    response.end('outside')
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address === 'string') {
    throw new Error('The outside server has no port')
  }
  const outside = `http://127.0.0.1:${address.port}`
  const aimed = (script: string): string => script.replaceAll('OUTSIDE', outside)

  const open = async (guarded: boolean): Promise<BrowserWindow> => {
    const window = new BrowserWindow({ show: false, webPreferences: { sandbox: true } })
    if (guarded) {
      registerHostFrameNavigationGuard(window.webContents)
    }
    await window.loadURL('data:text/html,<title>host</title><body>')
    await window.webContents.executeJavaScript("window.api = 'app api'")
    return window
  }
  const show = async (window: BrowserWindow, html: string): Promise<WebFrameMain> => {
    const host = JSON.stringify(buildNativeChatPageHost(html, 'page'))
    await window.webContents.executeJavaScript(`{
      const next = document.createElement('iframe')
      next.sandbox = 'allow-scripts'
      next.srcdoc = ${host}
      document.body.replaceChildren(next)
    }`)
    return pageFrame(window)
  }

  const results: unknown[] = []
  // The web version has no main process to guard navigation.
  for (const guarded of [true, false]) {
    const window = await open(guarded)
    const page = await show(window, DESIGN('第一页'))
    const heading = "document.querySelector('h1').textContent"
    const before = await page.executeJavaScript(heading)
    const clicked = await page.executeJavaScript(
      `document.querySelector('button').click(); ${heading}`
    )
    const reached = await page.executeJavaScript(aimed(REACHES))
    const edited = await (await show(window, DESIGN('改过的'))).executeJavaScript(heading)
    for (const leave of LEAVES) {
      const leaving = await show(window, DESIGN('离开'))
      await leaving.executeJavaScript(`setTimeout(() => { ${aimed(leave)} }); 0`)
      await pause(300)
    }
    const looping = await show(window, DESIGN('死循环'))
    await looping.executeJavaScript('setTimeout(() => { for (;;) {} }); 0')
    const hostWhileLooping = await Promise.race([
      window.webContents.executeJavaScript(
        "new Promise((resolve) => setTimeout(() => resolve(document.title + ' answers'), 300))"
      ),
      pause(5_000).then(() => 'frozen')
    ])
    results.push({ before, clicked, reached, edited, hostWhileLooping })
    window.destroy()
  }
  await writeElectronFixtureResult({ results, requests })
  server.close()
  app.exit(0)
}

void run().catch(async (error: unknown) => {
  await writeElectronFixtureResult({ error: String(error) })
  app.exit(1)
})
