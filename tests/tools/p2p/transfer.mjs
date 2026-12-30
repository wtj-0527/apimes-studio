// Run with `node --import tsx` (Node 24) and Playwright Chromium. Only host candidates, no external STUN.
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { chromium } from 'playwright-core'
import { P2P_DIAGNOSTICS_PAGE_SCRIPT } from '../../../src/main/apimes/p2p/p2p-diagnostics-page-script.ts'
import { P2P_DIAGNOSTICS_PAGE_HTML } from '../../../mobile/src/diagnostics/p2p/p2p-diagnostics-page.ts'

const browser = await chromium.launch({
  headless: true,
  args: ['--disable-features=WebRtcHideLocalIpsWithMdns'],
  executablePath: process.env.P2P_CHROMIUM
})
try {
  const desktop = await browser.newPage()
  const phone = await browser.newPage()
  await desktop.evaluate(P2P_DIAGNOSTICS_PAGE_SCRIPT)
  await phone.evaluate(() => {
    window.events = []
    window.ReactNativeWebView = { postMessage: (raw) => window.events.push(JSON.parse(raw)) }
  })
  await phone.setContent(P2P_DIAGNOSTICS_PAGE_HTML)
  async function event(type) {
    await phone.waitForFunction(() => window.events.length > 0, null, { timeout: 8000 })
    const message = await phone.evaluate(() => window.events.shift())
    assert.equal(message.t, type, message.detail)
    return message
  }
  const options = { download: true, stunUrls: [], gatherMs: 1500 }
  await event('ready')
  await phone.evaluate((m) => window.__p2p.handle(m), { ...options, t: 'start' })
  const { sdp } = await event('offer')
  const { answerSdp } = await desktop.evaluate((m) => window.__apimesP2p.open(m), {
    ...options,
    sessionId: 'test',
    offerSdp: sdp,
    ttlMs: 30000
  })
  await phone.evaluate((m) => window.__p2p.handle(m), {
    t: 'answer',
    download: true,
    sdp: answerSdp,
    connectMs: 5000
  })
  await event('connected')
  for (const size of [393216, 262143, 17]) {
    const original = randomBytes(size)
    const data = original.toString('base64')
    assert.equal(
      await desktop.evaluate((args) => window.__apimesP2p.send(args), ['wrong', size, data]),
      false
    )
    assert.equal(
      await desktop.evaluate((args) => window.__apimesP2p.send(args), ['test', size, data]),
      true
    )
    const range = await event('range')
    assert.equal(range.id, size)
    assert.deepEqual(Buffer.from(range.data, 'base64'), original)
  }
} finally {
  await browser.close()
}
