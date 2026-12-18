import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { resolveBundledOrcadRuntime } from '../runtime-launch/orcad-bundled-runtime'
import { resolveOrcadExitCode } from './orcad-exit-code'

it('prevents supervisor restart loops for torn runtime slots even when error text changes', () => {
  const dir = mkdtempSync(join(tmpdir(), 'runtime-slot-'))
  try {
    expect(resolveBundledOrcadRuntime(dir)).toBeNull()
    writeFileSync(join(dir, '.server-target'), 'linux-x64')
    const failure = (() => {
      try {
        resolveBundledOrcadRuntime(dir)
      } catch (error) {
        return error
      }
      throw new Error('Accepted incomplete slot')
    })()
    if (!(failure instanceof Error)) {
      throw failure
    }
    expect(resolveOrcadExitCode(failure)).toBe(78)
    expect(resolveOrcadExitCode(new Error(failure.message))).toBe(1)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
