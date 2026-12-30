import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'

const ASSETS = 'resources/app.asar.unpacked/out/renderer/assets'
const CHUNKS = 'resources/app.asar.unpacked/out/main/chunks'

function verify(files) {
  const app = mkdtempSync(join(tmpdir(), 'package-brand-'))
  onTestFinished(() => rmSync(app, { recursive: true, force: true }))
  for (const file of files) {
    mkdirSync(dirname(join(app, file)), { recursive: true })
    writeFileSync(join(app, file), '')
  }
  const { status, stderr } = spawnSync(
    'node',
    ['config/scripts/release/apimes/verify-package-brand.cjs', app],
    { encoding: 'utf8' }
  )
  return { status, stderr: stderr.replaceAll('\\', '/') }
}

it('accepts a bundler hash that happens to spell the upstream name', () => {
  const files = [
    `${ASSETS}/remote-server-update-runs-oRCa_px2.js`,
    `${ASSETS}/remote-server-update-runs-oRCa_px2.js.map`,
    `${CHUNKS}/main-lazy-boot-x-oRcA-1.js`
  ]

  expect(verify(files)).toMatchObject({ status: 0 })
})

it('rejects the upstream name anywhere but in that hash', () => {
  const files = [
    `${ASSETS}/orca-logo-Ab3dE_12.svg`,
    `${ASSETS}/orca-oRCa_px2.js`,
    `${ASSETS}/orca.js`,
    `${ASSETS}/open-orca.js`,
    `${ASSETS}/orca/logo-Ab3dE_12.svg`,
    'resources/orca/index-Ab3dE_12.js',
    'resources/tool-oRCa_px2.js'
  ]

  const { status, stderr } = verify(files)

  expect(status).toBe(1)
  expect(files.filter((file) => !stderr.includes(`\n${file}\n`))).toEqual([])
})
