import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parse } from 'yaml'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { currentAppleNightly, currentNightly, supersede } from './desktop-nightly.mjs'
import { prepareUpdater } from './mac-updater.mjs'

const workflow = (name) => parse(readFileSync(`.github/workflows/${name}.yml`, 'utf8'))
const release = workflow('apimes-release').jobs
const template = workflow('node-server-tests').jobs
it('keeps both releases independent of the arm queue and stages only after publication', () => {
  for (const name of ['linux', 'windows', 'server', 'macos']) {
    expect(release[name].needs).toEqual(['meta', 'template'])
  }
  expect(release.macos.if).toContain(
    "!cancelled() && needs.meta.result == 'success' && needs.template.result == 'success'"
  )
  expect(release.macos.if).not.toContain('publish')
  expect(release.publish.needs).toEqual(['meta', 'linux', 'windows', 'server', 'template'])
  expect(release['macos-stage'].needs).toEqual(['meta', 'macos', 'publish'])
  expect(release['macos-stage'].if).toBe(
    "!inputs.test_package && !cancelled() && needs.macos.result == 'success' && needs.publish.result == 'success' && needs.publish.outputs.superseded != 'true'"
  )
  expect(template.persistence.strategy.matrix.os).toContain('inputs.apimes_version')
  expect(
    release.macos.steps.some((step) => step.run?.includes('pnpm test:node-server --artifact'))
  ).toBe(true)
})
it('requires successful GitHub release creation before uploading to the download site', () => {
  const { steps } = release.publish
  const create = steps.findIndex((step) => step.run?.includes('gh release create "$TAG"'))
  const upload = steps.findIndex((step) => step.run?.includes('publish-download-site.sh desktop '))
  expect(create).toBeGreaterThanOrEqual(0)
  expect(upload).toBeGreaterThan(create)
  expect(steps[create]['continue-on-error']).toBeFalsy()
  expect(steps[create].if).toBe("steps.fresh.outputs.current != 'false'")
  expect(steps[upload].if).toBe(steps[create].if)
})
it('recovers release 51355310718 without replaying a successful publish', async () => {
  const { planRetry } = await import('./mac-queue.mjs')
  const run = {
    id: 51355310718,
    path: '.github/workflows/apimes-release.yml',
    conclusion: 'failure',
    run_attempt: 1,
    created_at: '2026-01-01T00:00:00Z'
  }
  const job = {
    id: 158661280118,
    name: 'template / persistence (macos-15-intel)',
    labels: ['macos-15-intel'],
    conclusion: 'cancelled',
    runner_name: '',
    steps: [],
    run_attempt: 1
  }
  const publish = { name: 'publish', conclusion: 'skipped', run_attempt: 1 }
  const published = { ...publish, conclusion: 'success' }
  const mac = { ...job, id: 2, name: 'macos', labels: ['macos-15'] }
  const notes = () => [
    { message: 'The job was not acquired by Runner of type hosted even after multiple attempts' }
  ]
  const now = Date.parse(run.created_at)
  const target = (jobs, event = run, time = now, count = jobs.length) =>
    planRetry(event, { jobs, total_count: count }, notes, time).target
  expect(target([job, publish, { ...mac, conclusion: 'skipped' }])).toBe(
    'actions/jobs/158661280118/rerun'
  )
  expect(target([job, { ...job, id: 3 }, publish])).toBe(
    'actions/runs/51355310718/rerun-failed-jobs'
  )
  expect(target([{ ...mac, run_attempt: 2 }, published], { ...run, run_attempt: 2 })).toBe(
    'actions/jobs/2/rerun'
  )
  const retry = { ...run, run_attempt: 2 }
  const retryJob = { ...job, run_attempt: 2 }
  expect(target([retryJob, publish], retry)).toBe('actions/jobs/158661280118/rerun')
  expect(target([retryJob, published, { ...publish, run_attempt: 2 }], retry)).toBeUndefined()
  // Mac capacity can be exhausted before the other platforms finish.
  expect(target([mac, published])).toBe('actions/jobs/2/rerun')
  expect(target([mac, { ...publish, conclusion: 'failure' }])).toBeUndefined()
  for (const name of ['windows', 'linux']) {
    expect(target([mac, { name, run_attempt: 1, conclusion: 'failure' }, publish])).toBeUndefined()
  }
  expect(target([job, published])).toBeUndefined()
  expect(target([mac, published], run, now + 5 * 3600000)).toBe('actions/jobs/2/rerun')
  expect(target([mac, job, published])).toBeUndefined()
  expect(target([job])).toBeUndefined()
  expect(target([job, publish], run, now, 3)).toBeUndefined()
  for (const conclusion of ['failure', 'timed_out', 'cancelled']) {
    expect(target([job, { ...publish, conclusion }])).toBeUndefined()
  }
  expect(target([job, publish], run, now + 6 * 3600000)).toBeUndefined()
  const late = { ...run, run_attempt: 23 }
  const lateJob = { ...job, run_attempt: 23 }
  const nearlySixHours = now + 6 * 3600000 - 1
  expect(target([lateJob, publish], late, nearlySixHours)).toBe('actions/jobs/158661280118/rerun')
  expect(target([lateJob, publish], late, now + 6 * 3600000)).toBeUndefined()
  expect(target([lateJob, publish], late, now, 3)).toBeUndefined()
  expect(
    target([lateJob, publish, { name: 'linux', run_attempt: 1, conclusion: 'failure' }], late)
  ).toBeUndefined()
  expect(
    target([{ ...job, run_attempt: 24 }, publish], { ...run, run_attempt: 24 })
  ).toBeUndefined()
})
it('retries only macos after Windows recovered and release 51506279112 published', async () => {
  const { planRetry } = await import('./mac-queue.mjs')
  const run = {
    id: 51506279112,
    path: '.github/workflows/apimes-release.yml',
    conclusion: 'failure',
    run_attempt: 2,
    created_at: '2026-01-01T00:00:00Z'
  }
  const failed = {
    name: 'template / persistence (windows-2022)',
    run_attempt: 1,
    conclusion: 'failure'
  }
  const recovered = { ...failed, run_attempt: 2, conclusion: 'success' }
  const mac = {
    id: 159207025194,
    name: 'macos',
    labels: ['macos-15'],
    runner_name: '',
    steps: [],
    conclusion: 'cancelled',
    run_attempt: 2
  }
  const jobs = [
    mac,
    recovered,
    failed,
    { name: 'publish', run_attempt: 1, conclusion: 'skipped' },
    { name: 'publish', run_attempt: 2, conclusion: 'success' }
  ]
  const target = (rows, total_count = rows.length) =>
    planRetry(
      run,
      { jobs: rows, total_count },
      () => [
        {
          message: 'The job was not acquired by Runner of type hosted even after multiple attempts'
        }
      ],
      Date.parse(run.created_at)
    ).target
  expect(target(jobs)).toBe('actions/jobs/159207025194/rerun')
  expect(target(jobs, jobs.length + 1)).toBeUndefined()
  expect(
    target(jobs.map((row) => (row === recovered ? { ...row, conclusion: 'failure' } : row)))
  ).toBeUndefined()
  expect(
    target([...jobs, { ...failed, name: 'template / persistence (windows-11-arm)' }])
  ).toBeUndefined()
})
it('starts a new check only when a staple in the latest one never got a Mac', async () => {
  const { watchStaple, latestHop } = await import('./mac-queue.mjs')
  // GitHub skips every job that needs an unassigned one, so the watcher has to run beside it.
  expect(workflow('apimes-mac-notarize').jobs['watch-staple'].needs).toBe('notarize')
  const run = { id: 52532003300, status: 'in_progress', conclusion: null, run_attempt: 1 }
  const staple = {
    id: 162532003300,
    name: 'staple (false, nightly, 0.0.7-nightly.406, ...)',
    labels: ['macos-15'],
    runner_name: '',
    steps: [],
    run_attempt: 1,
    status: 'completed',
    conclusion: 'cancelled'
  }
  const queued = { ...staple, runner_name: null, status: 'queued', conclusion: null }
  const taken = { ...queued, runner_name: 'GitHub Actions 1', status: 'in_progress' }
  const stapled = { ...taken, status: 'completed', conclusion: 'success' }
  const other = (job) => ({ ...job, id: 2, name: 'staple (stable)' })
  const watch = (
    polls,
    {
      hop = 0,
      event = run,
      latest = event,
      message = 'The job was not acquired by Runner of type hosted even after multiple attempts'
    } = {}
  ) => {
    let waits = 0
    const own = [
      { name: 'notarize', status: 'completed', conclusion: 'success', run_attempt: 1 },
      { name: 'watch-staple', status: 'in_progress', conclusion: null, run_attempt: 1 }
    ]
    const api = (path) => {
      if (path.includes('/jobs?')) {
        const jobs = [...own, ...polls[Math.min(waits, polls.length - 1)]]
        return JSON.stringify({ jobs, total_count: jobs.length })
      }
      if (path.startsWith('check-runs/')) {
        return JSON.stringify([{ message }])
      }
      return JSON.stringify({ workflow_runs: [latest] })
    }
    const next = watchStaple(
      event,
      hop,
      () => api,
      () => waits++
    )
    return { next, waits }
  }
  expect(watch([[], [queued], [queued], [staple]])).toEqual({ next: 1, waits: 3 })
  expect(watch([[queued], [taken]])).toEqual({ next: undefined, waits: 1 })
  // One channel can get a Mac while the other waits.
  expect(
    watch([
      [taken, other(queued)],
      [stapled, other(staple)]
    ])
  ).toEqual({ next: 1, waits: 1 })
  for (const jobs of [
    [staple, other({ ...stapled, conclusion: 'failure' })],
    [{ ...staple, labels: ['ubuntu-24.04'] }],
    [{ ...staple, steps: [{}] }],
    [staple, { name: 'promote-stapled (nightly)', conclusion: 'success', run_attempt: 1 }]
  ]) {
    expect(watch([jobs]).next).toBeUndefined()
  }
  expect(watch([[staple]], { message: 'Cancelled by user' }).next).toBeUndefined()
  // A newer check, or a rerun of this one, already covers the build.
  expect(watch([[staple]], { latest: { ...run, id: 52532003301 } }).next).toBeUndefined()
  expect(watch([[staple]], { latest: { ...run, run_attempt: 2 } }).next).toBeUndefined()
  const rerun = { ...run, run_attempt: 2 }
  const again = { ...staple, id: 3, run_attempt: 2 }
  expect(
    watch(
      [
        [staple, { ...queued, run_attempt: 2 }],
        [staple, again]
      ],
      { event: rerun }
    )
  ).toEqual({ next: 1, waits: 1 })
  expect(watch([[staple]], { hop: 71 }).next).toBe(72)
  expect(watch([[staple]], { hop: 72 }).next).toBeUndefined()
  expect(() => watch([[queued]])).toThrow('No staple result')
  const current = () => JSON.stringify({ workflow_runs: [run] })
  expect(latestHop(run, 71, current)).toBe(72)
  expect(latestHop(run, 72, current)).toBeUndefined()
})
it('serializes cancellation with writers and only retires older main pushes', async () => {
  const apple = workflow('apimes-mac-notarize').jobs
  for (const job of [
    release.supersede,
    release.publish,
    release['macos-stage'],
    apple.notarize,
    apple['promote-stapled']
  ]) {
    expect(job.concurrency).toEqual({
      group: 'apimes-download-writer',
      'cancel-in-progress': false,
      queue: 'max'
    })
  }
  expect(release.template.needs).toContain('supersede')
  expect(release.template.if).toContain("needs.supersede.outputs.current == 'true'")
  for (const job of [apple.staple, apple['promote-stapled']]) {
    const check = job.steps.findIndex((step) => step.id === 'fresh')
    const fetch = job.steps.findIndex((step) => step.uses?.startsWith('actions/download-artifact'))
    expect(check).toBeGreaterThanOrEqual(0)
    expect(check).toBeLessThan(fetch)
    expect(job.steps[check].if).toBe("matrix.build.channel == 'nightly'")
    expect(job.steps[fetch].if).toBe("steps.fresh.outputs.current != 'false'")
  }
  expect(release.supersede.if).toContain(
    "github.event_name == 'push' && github.ref == 'refs/heads/main'"
  )
  const head = 'c'.repeat(40)
  const old = { event: 'push', head_branch: 'main', id: 11, run_number: 11, status: 'in_progress' }
  const runs = [
    old,
    { ...old, id: 12, status: 'queued', run_number: 12 },
    { ...old, id: 13, head_branch: 'apimes-v1.0.0' },
    { ...old, id: 14, event: 'workflow_dispatch' },
    { ...old, id: 15, run_number: 15, head_sha: head },
    { ...old, id: 16, run_number: 16 },
    { ...old, id: 17, status: 'completed' }
  ]
  const cancelled = []
  const request = (path) => {
    if (path.startsWith('compare/')) {
      return JSON.stringify({ status: 'identical' })
    }
    if (path.endsWith('/cancel')) {
      return cancelled.push(path)
    }
    if (path.startsWith('actions/runs/')) {
      return '{"status":"completed"}'
    }
    if (path.includes('&status=')) {
      return JSON.stringify([{ workflow_runs: runs }])
    }
    return JSON.stringify({ workflow_runs: [runs[4]] })
  }
  expect(await supersede(11, 'a'.repeat(40), request)).toBe(false)
  expect(cancelled).toEqual([])
  expect(await supersede(15, head, request)).toBe(true)
  expect(cancelled).toEqual(['actions/runs/11/cancel', 'actions/runs/12/cancel'])
  expect(currentNightly(11, head.slice(0, 12), request)).toBe(false)
  expect(currentNightly(15, 'a'.repeat(12), request)).toBe(false)
  expect(currentNightly(15, head.slice(0, 12), request)).toBe(true)
})
it('keeps nightly 308 through a mobile-only push until a newer release run exists', async () => {
  const commit = '2720108dcd001aec2f0009a3ec8dce61c3f85cc0'
  const version = '0.0.4-nightly.308'
  const run = { id: 51520318901, run_number: 308, head_sha: commit }
  let latest = run
  let status = 'ahead'
  const request = (path) => {
    if (path.startsWith('compare/')) {
      return JSON.stringify({ status, head_commit: { sha: 'a1f1d63aea85' } })
    }
    if (path.includes('&status=')) {
      return '[]'
    }
    return JSON.stringify({ workflow_runs: [latest] })
  }
  const apple = () => currentAppleNightly(version, commit.slice(0, 12), request)
  expect(currentNightly(308, commit, request)).toBe(true)
  expect(await supersede(308, commit, request)).toBe(true)
  expect(apple()).toBe(true)
  status = 'behind'
  expect(apple()).toBe(false)
  status = 'identical'
  latest = { ...run, id: 51520318902, run_number: 309 }
  expect(await supersede(308, commit, request)).toBe(false)
  expect(currentNightly(308, commit, request)).toBe(false)
  expect(apple()).toBe(false)
})

it('defers nightly 299 to 301 even if 301 starts during the Mac retry check', async () => {
  const { releaseRetry } = await import('./mac-queue.mjs')
  const run = {
    id: 51351337007,
    workflow_id: 42,
    run_number: 299,
    head_sha: 'de949861',
    event: 'push',
    head_branch: 'main',
    path: '.github/workflows/apimes-release.yml',
    status: 'completed',
    conclusion: 'cancelled',
    run_attempt: 20,
    created_at: new Date().toISOString()
  }
  const next = { ...run, id: 51362037956, run_number: 301, head_sha: 'f3489c10' }
  const mac = {
    id: 158675464061,
    name: 'macos',
    run_attempt: 20,
    conclusion: 'cancelled',
    labels: ['macos-15'],
    runner_name: '',
    steps: []
  }
  const published = { name: 'publish', conclusion: 'success', run_attempt: 1 }
  const decide = (newer, jobs = [], event = run) => {
    const api = (path) => {
      if (path.startsWith('actions/workflows/')) {
        return JSON.stringify({ workflow_runs: [...newer(), run] })
      }
      if (path.startsWith('compare/')) {
        return JSON.stringify({ status: 'ahead' })
      }
      if (path.startsWith('check-runs/')) {
        return JSON.stringify([{ message: 'The job was not acquired by Runner of type hosted' }])
      }
      if (path.includes('/jobs?')) {
        const history = path.includes(String(next.id)) ? jobs : [mac, published]
        return JSON.stringify({ jobs: history, total_count: history.length })
      }
      return JSON.stringify(event)
    }
    return releaseRetry(event, api)?.target
  }
  const active = { ...next, status: 'in_progress', conclusion: null }
  expect(decide(() => [])).toBe('actions/jobs/158675464061/rerun')
  let scan = 0
  expect(decide(() => (++scan === 1 ? [] : [active]))).toBeUndefined()
  expect(decide(() => [active])).toBeUndefined()
  expect(decide(() => [{ ...next, conclusion: 'success' }])).toBeUndefined()
  expect(decide(() => [next], [published])).toBeUndefined()
  expect(
    decide(() => [next], [mac, { ...published, run_attempt: 2, conclusion: 'skipped' }])
  ).toBeUndefined()
  const failed = [
    { ...mac, conclusion: 'failure' },
    { ...published, run_attempt: 2, conclusion: 'skipped' }
  ]
  expect(decide(() => [next], failed)).toBeUndefined()
  expect(decide(() => [next], failed, next)).toBeUndefined()
  expect(decide(() => [active], [], { ...run, event: 'workflow_dispatch' })).toBe(
    'actions/jobs/158675464061/rerun'
  )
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

// The manifests come from electron-builder's own writer and the release config, so their names are real.
async function buildMacUpdate(dir, version, publish) {
  const require = createRequire(import.meta.url)
  const requireFromBuilder = createRequire(require.resolve('electron-builder/package.json'))
  const requireFromLib = createRequire(requireFromBuilder.resolve('app-builder-lib/package.json'))
  const { Platform } = requireFromLib('./out/core')
  const { AppInfo } = requireFromLib('./out/appInfo')
  const { Arch } = requireFromLib('builder-util')
  const { getPublishConfigs } = requireFromLib('./out/publish/PublishManager')
  const { createUpdateInfoTasks, writeUpdateInfoFiles } = requireFromLib(
    './out/publish/updateInfoBuilder'
  )
  const releaseConfig = require('../../../apimes-builder.config.cjs')
  const config = { ...releaseConfig, ...(publish ? { publish } : {}) }
  const info = { metadata: { name: 'apimes-studio', version }, config }
  info.appInfo = new AppInfo(info, null)
  const packager = {
    platform: Platform.MAC,
    appInfo: info.appInfo,
    platformSpecificBuildOptions: config.mac,
    config,
    info,
    expandMacro: (value) => value,
    getResource: async () => null,
    emitArtifactCreated: async () => {}
  }
  const tasks = []
  for (const ext of ['dmg', 'zip']) {
    for (const arch of ['arm64', 'x64']) {
      const file = join(dir, `update-macos-${arch}.${ext}`)
      writeFileSync(file, `${ext} ${arch}`)
      const event = { packager, file, arch: Arch[arch], target: { outDir: dir } }
      const publishConfigs = await getPublishConfigs(packager, null, event.arch, false)
      tasks.push(...(await createUpdateInfoTasks(event, publishConfigs)))
    }
  }
  await writeUpdateInfoFiles(tasks, packager)
}

const manifestsIn = (dir) => readdirSync(dir).filter((name) => name.endsWith('.yml'))

describe('prepareUpdater', () => {
  let dir
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'mac-update-'))
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it('writes no update manifest for a test package', async () => {
    const require = createRequire(import.meta.url)
    const path = require.resolve('../../../apimes-builder.config.cjs')
    const previous = process.env.APIMES_STUDIO_TEST_PACKAGE
    try {
      process.env.APIMES_STUDIO_TEST_PACKAGE = 'true'
      delete require.cache[path]
      await buildMacUpdate(dir, '0.0.4-test.42', require(path).publish)
      expect(manifestsIn(dir)).toEqual([])
    } finally {
      delete require.cache[path]
      if (previous === undefined) {
        delete process.env.APIMES_STUDIO_TEST_PACKAGE
      } else {
        process.env.APIMES_STUDIO_TEST_PACKAGE = previous
      }
    }
  })

  it.each(['0.0.3', '0.0.3-nightly.232'])(
    'keeps only the verified ZIPs of %s in the manifest electron-builder wrote',
    async (version) => {
      await buildMacUpdate(dir, version)
      expect(manifestsIn(dir)).toEqual(['latest-mac.yml'])
      await expect(prepareUpdater(dir, '0.0.4')).rejects.toThrow('Wrong Mac updater version')

      await prepareUpdater(dir, version)
      const manifest = parse(readFileSync(join(dir, 'latest-mac.yml'), 'utf8'))
      expect(manifest.version).toBe(version)
      expect(manifest.path).toBe('update-macos-x64.zip')
      expect(manifest.files.map((entry) => entry.url)).toEqual([
        'update-macos-arm64.zip',
        'update-macos-x64.zip'
      ])

      writeFileSync(join(dir, 'update-macos-x64.zip'), 'changed')
      await expect(prepareUpdater(dir, version)).rejects.toThrow('update-macos-x64.zip')
      rmSync(join(dir, 'update-macos-arm64.zip'))
      await expect(prepareUpdater(dir, version)).rejects.toThrow('update-macos-arm64.zip')
    }
  )

  it('names the manifests it found when latest-mac.yml is not the only one', async () => {
    const version = '0.0.3-nightly.232'
    await expect(prepareUpdater(dir, version)).rejects.toThrow('found: none')
    // A generic provider is what makes electron-builder name the manifest after the prerelease.
    await buildMacUpdate(dir, version, { provider: 'generic', url: 'https://offline.invalid' })
    await expect(prepareUpdater(dir, version)).rejects.toThrow('found: nightly-mac.yml')
    await buildMacUpdate(dir, version)
    await expect(prepareUpdater(dir, version)).rejects.toThrow(
      /found: (?=.*latest-mac\.yml)(?=.*nightly-mac\.yml)/
    )
  })
})
