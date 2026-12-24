const { chromium } = require(process.env.PW || 'playwright'),
  fs = require('fs')
const dir = '/Volumes/Work/artifacts/apimes-studio/0.0.5-mobile-home/final/'
fs.mkdirSync(dir, { recursive: true })
;(async () => {
  const { outputFiles } = await require('esbuild').build({
    entryPoints: ['preview.tsx'],
    bundle: true,
    write: false,
    jsx: 'automatic',
    define: { __DEV__: 'false', 'process.env.NODE_ENV': '"production"' },
    alias: { 'react-native': 'react-native-web' },
    resolveExtensions: ['.web.tsx', '.web.ts', '.tsx', '.ts', '.web.js', '.js', '.json'],
    plugins: [
      {
        name: 'fixtures',
        setup(b) {
          b.onResolve({ filter: /.*/ }, (a) => {
            if (
              ['react-native-reanimated', '@react-native/assets-registry/registry'].includes(a.path)
            )
              return { path: process.cwd() + '/fixtures.cjs' }
            if (
              !a.importer.includes('/mobile/src/') ||
              /^(react|@hugeicons)/.test(a.path) ||
              /\/(theme|icons)\/|app-icon|themed-styles|mobile-theme|mobile-code-font|use-mobile-color-scheme|home-list-styles|section-header-styles|home-tab-icons|ListGroup|ListRow|StatusDot|CountBadge|home-bot-duplicate-names|\/BotFace$/.test(
                a.path
              )
            )
              return
            return { path: process.cwd() + '/fixtures.cjs' }
          })
        }
      }
    ]
  })
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME })
  try {
    for (const name of ['zh-light', 'zh-dark', 'en-light', 'zh-long', 'zh-empty', 'zh-narrow']) {
      const page = await browser.newPage({
        viewport: { width: name === 'zh-narrow' ? 320 : 402, height: name === 'zh-long' ? 940 : 874 },
        deviceScaleFactor: 2
      })
      page.on('pageerror', (e) => console.log(e.stack.slice(0, 550)))
      await page.setContent(
        '<!doctype html><style>body{margin:0}::-webkit-scrollbar{display:none}</style><div id="root"></div>'
      )
      await page.evaluate((v) => (window.mode = v), name)
      await page.addScriptTag({ content: outputFiles[0].text })
      await page.getByRole('tab').first().waitFor()
      await page.evaluate(() => document.fonts.ready)
      let t = await page.locator('body').innerText()
      if (!t.includes(name === 'en-light' ? 'Studio' : '工作室')) throw Error(t)
      console.log(name, await page.evaluate(() => document.body.scrollWidth))
      await page.screenshot({ path: dir + name + '.png' })
    }
  } finally {
    await browser.close()
  }
})()
