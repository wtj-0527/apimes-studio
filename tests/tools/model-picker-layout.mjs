// Run with node tests/tools/model-picker-layout.mjs after installing Playwright Chromium.
import { chromium, expect } from '@playwright/test'
import { createServer } from 'vite'

const server = await createServer({
  configFile: 'config/vite.fixtures.config.ts',
  server: { port: 0 }
})
try {
  await server.listen()
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.APIMES_STUDIO_FIXTURES_BROWSER
  })
  try {
    const page = await browser.newPage({ reducedMotion: 'reduce' })
    const open = async (id, width, height, top) => {
      await page.setViewportSize({ width, height })
      await page.goto(`${server.resolvedUrls.local[0]}fixtures.html?id=${id}`)
      if (top !== undefined) {
        const trigger = page.locator('[data-agent-launch-picker-trigger]')
        await trigger.evaluate(
          (el, y) =>
            Object.assign(el.style, {
              position: 'fixed',
              right: '24px',
              top: `${y}px`,
              width: '300px'
            }),
          top
        )
        await trigger.click()
      }
      const list = page.locator('[cmdk-list]').first()
      const rows = list.locator('[cmdk-item]')
      await expect(rows.first()).toBeInViewport({ ratio: 0.99 })
      const popup = page
        .locator('[role=menu], [role=dialog]')
        .filter({ has: page.locator('[cmdk-list]') })
        .last()
      await expect(popup).toBeInViewport({ ratio: 0.999 })
      return { list, rows }
    }
    const bot = 'agent/AgentLaunchPicker:botSwitcher'
    const { rows, list } = await open(bot, 653, 469, 162)
    await expect(rows.nth(1)).toBeInViewport({ ratio: 0.99 })
    await list.evaluate((el) => {
      el.scrollTop = el.scrollHeight
    })
    await expect(rows.last()).toBeInViewport({ ratio: 0.99 })
    const narrow = await open(bot, 360, 390, 320)
    await expect(narrow.rows.last()).toBeInViewport({ ratio: 0.99 })
    const search = page.locator('[cmdk-input]')
    await search.fill('GPT-6.1-Terra')
    await expect(narrow.rows).toHaveCount(1)
    await expect(narrow.rows.first()).toBeInViewport({ ratio: 0.99 })
    await search.fill('GPT')
    await expect(narrow.rows.nth(6)).toBeAttached()
    await expect(narrow.rows.last()).not.toBeInViewport()
    await narrow.list.evaluate((el) => {
      el.scrollTop = el.scrollHeight
    })
    await expect(narrow.rows.last()).toBeInViewport({ ratio: 0.99 })
    await open(bot, 360, 320, 140)
    await open('agent/AgentLaunchPicker:dropdownClaude', 640, 480)
    await open('native-chat/session/options/controls/NativeChatHarnessSwitcher:open', 520, 430)
  } finally {
    await browser.close()
  }
} finally {
  await server.close()
}
