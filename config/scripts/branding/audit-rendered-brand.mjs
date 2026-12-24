// Runtime brand check (docs/apimes/FORK.md): pages built from runtime or remote data (plugin catalogs,
// manifests) never pass the static audit, so this reads what a running dev build renders. Chromium's
// innerText applies text-transform, so an uppercased "APIMES" heading is caught too.
//
//   APIMES_STUDIO_BACKGROUND_LAUNCH=1 pnpm dev   # prints its --remote-debugging-port
//   node config/scripts/branding/audit-rendered-brand.mjs --port 9333 [--plugin "Word Document Viewer"]…
//
// Opens Settings → Plugins and each named official plugin's page, then lists every line that still
// says Orca, ORCA or APIMES. Third-party catalogs' own text is theirs, so name official plugins only.
import { pluginCompatibilityLabels } from './brand-copy-policy.mjs'
import { chromium } from 'playwright-core'

function parseArgs(argv) {
  /** @type {{ port: number | null, plugins: string[] }} */
  const options = { port: null, plugins: [] }
  for (let index = 0; index < argv.length; index += 2) {
    const [flag, value] = [argv[index], argv[index + 1]]
    if (typeof value !== 'string') {
      throw new Error(`${flag} needs a value.`)
    }
    if (flag === '--port') {
      options.port = Number(value)
    } else if (flag === '--plugin') {
      options.plugins.push(value)
    } else {
      throw new Error(`Unknown argument: ${flag}`)
    }
  }
  if (!Number.isInteger(options.port)) {
    throw new Error('Pass --port <the dev build’s --remote-debugging-port>.')
  }
  if (options.plugins.length === 0) {
    options.plugins.push('Word Document Viewer')
  }
  return options
}

const UPSTREAM_NAME = /\bOrca\b|\bORCA\b(?!-)|\bAPIMES\b(?![_-])/

function staleLines(text) {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => UPSTREAM_NAME.test(line) && !pluginCompatibilityLabels.has(line))
}

async function rendererPage(browser) {
  const pages = browser.contexts().flatMap((context) => context.pages())
  for (const page of pages) {
    if (await page.evaluate(() => typeof window.__store?.getState === 'function')) {
      return page
    }
  }
  throw new Error('No dev renderer with window.__store found; run a development build.')
}

async function settle(page) {
  await page.waitForLoadState('domcontentloaded')
  await page.waitForTimeout(1_500)
}

// A plugin page's first button goes back to the list; the pane reopens on the last page shown.
async function backToList(page) {
  const back = page.locator('article[aria-labelledby="plugin-detail-heading"] > button').first()
  if ((await back.count()) > 0) {
    await back.click()
    await settle(page)
  }
}

const { port, plugins } = parseArgs(process.argv.slice(2))
const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`)
const findings = []
try {
  const page = await rendererPage(browser)
  await page.evaluate(() => {
    const state = window.__store.getState()
    state.openSettingsTarget({ pane: 'plugins', repoId: null })
    state.openSettingsPage()
  })
  await settle(page)
  await backToList(page)
  for (const name of plugins) {
    await page.locator('[data-plugin-row-name]', { hasText: name }).first().click()
    await settle(page)
    for (const line of staleLines(await page.locator('body').innerText())) {
      findings.push(`${name}: ${line}`)
    }
    await backToList(page)
  }
} finally {
  await browser.close()
}

if (findings.length > 0) {
  console.error(`Rendered copy still names upstream (${findings.length}):`)
  for (const finding of findings) {
    console.error(`  ${finding}`)
  }
  process.exit(1)
}
console.log(`No upstream name on ${plugins.length} plugin page(s).`)
