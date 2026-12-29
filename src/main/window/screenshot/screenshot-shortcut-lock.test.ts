import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { lockScreenshotChord } from './screenshot-shortcut-lock'

// Only macOS uses the lock; Windows has no socket files.
describe.skipIf(process.platform === 'win32')('lockScreenshotChord', () => {
  let directory: string
  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'shot-lock-'))
  })
  afterEach(() => rmSync(directory, { recursive: true, force: true }))

  it('gives a chord to one copy of the app until that copy lets go', async () => {
    const first = await lockScreenshotChord('Command+Shift+S', directory)
    expect(first).not.toBeNull()
    expect(await lockScreenshotChord('Command+Shift+S', directory)).toBeNull()
    const other = await lockScreenshotChord('Command+Shift+X', directory)
    expect(other).not.toBeNull()
    first?.()
    other?.()
    await expect.poll(() => readdirSync(directory)).toEqual([])
    const again = await lockScreenshotChord('Command+Shift+S', directory)
    expect(again).not.toBeNull()
    again?.()
  })

  it('takes over from a copy that crashed without cleaning up', async () => {
    const probe = await lockScreenshotChord('Alt+Shift+S', directory)
    const path = join(directory, readdirSync(directory)[0])
    probe?.()
    await expect.poll(() => existsSync(path)).toBe(false)
    // Killed while listening, so its socket file stays behind.
    spawnSync(process.execPath, [
      '-e',
      `require('net').createServer().listen(${JSON.stringify(path)}, () => process.kill(process.pid, 'SIGKILL'))`
    ])
    expect(existsSync(path)).toBe(true)
    const release = await lockScreenshotChord('Alt+Shift+S', directory)
    expect(release).not.toBeNull()
    release?.()
  })
})
