const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const { mkdirSync, mkdtempSync, rmSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { resolve } = require('node:path')

const [version, ...resources] = process.argv.slice(2)
assert.ok(
  version && resources.length,
  'Expected a release version and packaged resources directories'
)
for (const directory of resources) {
  const launcher = resolve(directory, 'bin', process.platform === 'win32' ? 'apimes.exe' : 'apimes')
  const home = mkdtempSync(resolve(tmpdir(), 'apimes-cli-check-'))
  try {
    // A session launcher or a profile's Bun runtime would bypass the packaged JS.
    const env = {
      PATH: process.env.PATH,
      SystemRoot: process.env.SystemRoot,
      HOME: home,
      USERPROFILE: home,
      APPDATA: home,
      LOCALAPPDATA: home,
      APIMES_STUDIO_USER_DATA_PATH: home,
      APIMES_STUDIO_BACKGROUND_LAUNCH: '1',
      APIMES_STUDIO_DISABLE_BUN_AOT_RUNTIME: '1'
    }
    const run = (flag) =>
      execFileSync(launcher, [flag], {
        cwd: home,
        env,
        encoding: 'utf8',
        windowsHide: true,
        timeout: 30000
      }).trim()
    assert.equal(run('--version'), version)
    assert.match(run('--help'), /^Usage: apimes /m)
    if (
      process.platform === 'win32' &&
      process.env.APIMES_STUDIO_REQUIRE_BUNDLED_BUN_AOT_RUNTIME === '1'
    ) {
      const profile = resolve(home, 'runtime', 'bun-aot', version)
      mkdirSync(profile, { recursive: true })
      writeFileSync(resolve(profile, '.cli-enabled'), '1')
      for (const mode of ['electron', 'bundled']) {
        env.APIMES_STUDIO_DISABLE_BUN_AOT_RUNTIME = mode === 'electron' ? '1' : '0'
        assert.equal(run('--version'), version)
        const samples = Array.from({ length: 11 }, () => {
          const start = performance.now()
          assert.equal(run('--version'), version)
          return performance.now() - start
        })
        console.log(
          `Windows CLI ${mode} --version median (11 runs): ${samples.sort((a, b) => a - b)[5].toFixed(1)} ms`
        )
      }
    }
    console.log(`Verified ${launcher} (${version})`)
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
}
