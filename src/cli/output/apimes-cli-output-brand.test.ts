import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setApimesUpstreamTestMode } from '../../shared/branding/apimes-fork-mode'
import { runsOrcaOrchestrationWait } from '../../shared/cli/orca-cli-invocations'
import {
  buildWindowsDispatchBriefPointer,
  getOrcaDispatchBriefPointerDispatchId
} from '../../shared/orchestration/workers/dispatch-brief-pointer'
import { installApimesCliOutputBrand } from './apimes-cli-output-brand'
import { printResult } from './command-result-output'

beforeEach(() => setApimesUpstreamTestMode(false))
afterEach(() => setApimesUpstreamTestMode(true))

describe('APIMes Studio CLI copy', () => {
  it('rewrites what the CLI prints but not titles or machine channels', () => {
    const written: unknown[] = []
    const spy = vi.spyOn(process.stdout, 'write').mockImplementation((chunk: unknown) => {
      written.push(chunk)
      return true
    })
    const log = vi
      .spyOn(console, 'log')
      .mockImplementation((line: string) => void process.stdout.write(line))
    try {
      installApimesCliOutputBrand(['mcp', 'stdio-bridge'])
      process.stdout.write('orca terminal list\n')
      installApimesCliOutputBrand(['terminal', 'list'])
      process.stdout.write('Orca: run `orca terminal list`\n')
      process.stdout.write(Buffer.from('orca'))
      printResult(
        {
          id: '1',
          ok: true,
          result: { item: { title: '清理 Orca 残留' }, next: 'orca bot item show 2' },
          _meta: { runtimeId: 'r' }
        },
        false,
        ({ item, next }) => `Linked to item 2 ${JSON.stringify(item.title)} in Orca: ${next}`
      )
    } finally {
      log.mockRestore()
      spy.mockRestore()
    }
    expect(written[0]).toBe('orca terminal list\n')
    expect(written[1]).toBe('APIMes: run `apimes terminal list`\n')
    expect(Buffer.isBuffer(written[2])).toBe(true)
    expect(written[3]).toBe('Linked to item 2 "清理 Orca 残留" in APIMes: apimes bot item show 2')
  })

  it('briefs workers with APIMes Studio’s name and still reads the brief back', () => {
    const pointer = buildWindowsDispatchBriefPointer('ctx_abc')
    expect(pointer).toContain('started by APIMes Studio')
    expect(pointer).toContain('`apimes orchestration brief --dispatch ctx_abc`')
    expect(getOrcaDispatchBriefPointerDispatchId(pointer)).toBe('ctx_abc')
  })

  it('recognises agents running the apimes command', () => {
    expect(runsOrcaOrchestrationWait('apimes orchestration check --wait')).toBe(true)
    expect(runsOrcaOrchestrationWait('apimes.cmd orchestration check --wait')).toBe(true)
  })
})
