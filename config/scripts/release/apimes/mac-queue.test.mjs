import { readFileSync } from 'node:fs'
import { parse } from 'yaml'
import { expect, it } from 'vitest'

const workflow = (name) => parse(readFileSync(`.github/workflows/${name}.yml`, 'utf8'))
const release = workflow('apimes-release').jobs
const template = workflow('node-server-tests').jobs
it('keeps both releases independent of the arm queue and stages only after publication', () => {
  expect(release.publish.needs).toEqual(['meta', 'linux', 'windows', 'server', 'template'])
  expect(release['macos-stage'].needs).toEqual(['meta', 'macos', 'publish'])
  expect(template.persistence.strategy.matrix.os).toContain('inputs.apimes_version')
  expect(
    release.macos.steps.some((step) => step.run?.includes('pnpm test:node-server --artifact'))
  ).toBe(true)
})
it('only retries an unassigned job with a capacity annotation within both limits', async () => {
  const { retryable } = await import('./mac-queue.mjs')
  const run = { run_attempt: 1, created_at: '2026-01-01T00:00:00Z' }
  const job = { name: 'macos', conclusion: 'cancelled', runner_name: '', steps: [], run_attempt: 1 }
  const notes = [
    { message: 'The job was not acquired by Runner of type hosted even after multiple attempts' }
  ]
  const now = Date.parse(run.created_at)
  expect(retryable(run, job, notes, now)).toBe(true)
  expect(retryable(run, job, [], now)).toBe(false)
  for (const patch of [
    { name: 'publish' },
    { runner_name: 'Mac' },
    { conclusion: 'failure' },
    { conclusion: 'success' },
    { run_attempt: 2 }
  ]) {
    expect(retryable(run, { ...job, ...patch }, notes, now)).toBe(false)
  }
  expect(retryable({ ...run, run_attempt: 4 }, { ...job, run_attempt: 4 }, notes, now)).toBe(false)
  expect(retryable(run, job, notes, now + 6 * 3600000)).toBe(false)
})
it('permits only the explicit cold-cache target exception', async () => {
  const { releaseTargets } = await import('./mac-slot.mjs')
  expect(releaseTargets('missing')).toEqual([
    'darwin-x64',
    'linux-arm64-glibc',
    'linux-x64-glibc',
    'linux-arm64-musl',
    'linux-x64-musl',
    'win32-arm64',
    'win32-x64'
  ])
  expect(releaseTargets('verified')).toContain('darwin-arm64')
  expect(() => releaseTargets('')).toThrow()
})

it('publishes only verified ZIPs from the same version when Mac arrives late', async () => {
  const { mkdtempSync, rmSync, writeFileSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { prepareUpdater } = await import('./mac-updater.mjs')
  const dir = mkdtempSync(join(tmpdir(), 'mac-update-'))
  try {
    const file = join(dir, 'latest-mac.yml')
    const sha512 =
      '3a81oZNherrMQXNJriBBMRLm+k6JqX6iCp7u5ktV05ohkpkqJ0/BqDa6PCOj/uu9RU1EI2Q86A4qmslPpUyknw=='
    const arm = 'update-macos-arm64.zip'
    const x64 = 'update-macos-x64.zip'
    writeFileSync(
      file,
      JSON.stringify({
        version: '0.0.3',
        files: [{ url: 'sealed.dmg' }, { url: arm, sha512 }, { url: x64, sha512 }]
      })
    )
    writeFileSync(join(dir, arm), 'abc')
    await expect(prepareUpdater(dir, '0.0.3')).rejects.toThrow()
    writeFileSync(join(dir, x64), 'abc')
    await expect(prepareUpdater(dir, '0.0.4')).rejects.toThrow()
    await prepareUpdater(dir, '0.0.3')
    expect(parse(readFileSync(file, 'utf8')).files.map((entry) => entry.url)).toEqual([arm, x64])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
