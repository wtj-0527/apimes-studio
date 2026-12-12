// mes-rename: keep legacy orcad names
import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  LEGACY_ORCAD_CLEANED_MARKER,
  legacyOrcadCleanupPosixCommand,
  legacyOrcadCleanupWindowsScript
} from './legacy-orcad-install-cleanup'

const children: ChildProcess[] = []
let root = ''

afterEach(() => {
  for (const child of children.splice(0)) {
    child.kill('SIGKILL')
  }
  if (root) {
    rmSync(root, { recursive: true, force: true })
  }
})

function idle(...args: string[]): ChildProcess {
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)', ...args], {
    stdio: 'ignore'
  })
  children.push(child)
  return child
}

function exited(child: ChildProcess): Promise<boolean> {
  if (child.exitCode !== null || child.signalCode !== null) {
    return Promise.resolve(true)
  }
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), 3000)
    child.once('exit', () => {
      clearTimeout(timer)
      resolve(true)
    })
  })
}

describe.skipIf(process.platform === 'win32')('legacyOrcadCleanupPosixCommand', () => {
  it('stops the old daemon, leaves a recycled PID alone and removes only old names', async () => {
    root = mkdtempSync(join(tmpdir(), 'legacy-orcad-'))
    const slot = join(root, 'orcad-1.2.3+abc')
    const staleSlot = join(root, 'orcad-1.2.2')
    mkdirSync(slot)
    mkdirSync(staleSlot)
    mkdirSync(join(root, 'apimes-studiod-1.2.4'))
    mkdirSync(join(root, 'orcad-state-snapshots'))
    for (const name of [
      'orcad-active.json',
      'orcad-host-script-ab12.js',
      'orcad-secret-store-x.json'
    ]) {
      writeFileSync(join(root, name), '{}')
    }
    const daemon = idle(join(slot, 'orcad.js'))
    const unrelated = idle()
    writeFileSync(join(slot, '.orcad-pid'), `${daemon.pid}\n`)
    writeFileSync(join(staleSlot, '.orcad-pid'), `${unrelated.pid}\n`)

    const output = execFileSync('/bin/sh', ['-c', legacyOrcadCleanupPosixCommand(root)], {
      encoding: 'utf8'
    })

    expect(output).toContain(LEGACY_ORCAD_CLEANED_MARKER)
    expect(await exited(daemon)).toBe(true)
    expect(unrelated.exitCode).toBeNull()
    expect(readdirSync(root).sort()).toEqual(['apimes-studiod-1.2.4', 'orcad-secret-store-x.json'])
  })

  it('answers at once when the root does not exist', () => {
    const output = execFileSync(
      '/bin/sh',
      ['-c', legacyOrcadCleanupPosixCommand(join(tmpdir(), 'legacy-orcad-missing-root'))],
      { encoding: 'utf8' }
    )
    expect(output).toContain(LEGACY_ORCAD_CLEANED_MARKER)
    expect(existsSync(join(tmpdir(), 'legacy-orcad-missing-root'))).toBe(false)
  })
})

describe('legacyOrcadCleanupWindowsScript', () => {
  it('checks the command line before stopping and keeps the secret store', () => {
    const command = legacyOrcadCleanupWindowsScript('C:\\Users\\me\\.apimes-studio-remote')
    expect(command).toContain('CommandLine.Contains')
    expect(command).toContain('.orcad-process.json')
    expect(command).toContain('orcad-active.json')
    expect(command).not.toContain('orcad-secret-store')
  })
})
