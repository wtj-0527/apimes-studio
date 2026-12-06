import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setMesUpstreamTestMode } from '../../shared/branding/mes-fork-mode'
import { runsOrcaOrchestrationWait } from '../../shared/cli/orca-cli-invocations'
import {
  buildWindowsDispatchBriefPointer,
  getOrcaDispatchBriefPointerDispatchId
} from '../../shared/orchestration/workers/dispatch-brief-pointer'
import { installMesCliOutputBrand } from './mes-cli-output-brand'

beforeEach(() => setMesUpstreamTestMode(false))
afterEach(() => setMesUpstreamTestMode(true))

describe('APIMes Studio CLI copy', () => {
  it('rewrites what the CLI prints but passes machine channels through', () => {
    const written: unknown[] = []
    const spy = vi.spyOn(process.stdout, 'write').mockImplementation((chunk: unknown) => {
      written.push(chunk)
      return true
    })
    try {
      installMesCliOutputBrand(['mcp', 'stdio-bridge'])
      process.stdout.write('orca terminal list\n')
      installMesCliOutputBrand(['terminal', 'list'])
      process.stdout.write('Orca: run `orca terminal list`\n')
      process.stdout.write(Buffer.from('orca'))
    } finally {
      spy.mockRestore()
    }
    expect(written[0]).toBe('orca terminal list\n')
    expect(written[1]).toBe('APIMes Studio: run `apimes-studio terminal list`\n')
    expect(Buffer.isBuffer(written[2])).toBe(true)
  })

  it('briefs workers with APIMes Studio’s name and still reads the brief back', () => {
    const pointer = buildWindowsDispatchBriefPointer('ctx_abc')
    expect(pointer).toContain('started by APIMes Studio')
    expect(pointer).toContain('`apimes-studio orchestration brief --dispatch ctx_abc`')
    expect(getOrcaDispatchBriefPointerDispatchId(pointer)).toBe('ctx_abc')
  })

  it('recognises agents running the apimes-studio command', () => {
    expect(runsOrcaOrchestrationWait('apimes-studio orchestration check --wait')).toBe(true)
    expect(runsOrcaOrchestrationWait('apimes-studio.cmd orchestration check --wait')).toBe(true)
  })
})
