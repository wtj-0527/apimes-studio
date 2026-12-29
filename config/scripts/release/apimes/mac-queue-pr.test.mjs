import { readdirSync, readFileSync } from 'node:fs'
import { parse } from 'yaml'
import { expect, it } from 'vitest'
import { createApi, jobHistory, matchesPr, planRetry, prWorkflows } from './mac-queue.mjs'

const run = {
  id: 51294794595,
  run_attempt: 1,
  conclusion: 'failure',
  created_at: '2026-01-01T00:00:00Z',
  head_sha: 'abe2a9d75657c8939496f747156da68bbcc56d42',
  head_branch: 'sync/upstream-v1.4.319',
  head_repository: { full_name: 'wtj-0527/apimes-studio' },
  pull_requests: []
}
const now = Date.parse(run.created_at)
const job = {
  id: 158454722156,
  run_attempt: 1,
  conclusion: 'cancelled',
  labels: ['macos-15'],
  runner_name: '',
  steps: []
}
const capacity = () => [
  { message: 'The job was not acquired by Runner of type hosted even after multiple attempts' }
]
const history = (...jobs) => ({ jobs, total_count: jobs.length })

it('only retries a Mac that never acquired a runner', () => {
  expect(planRetry(run, history(job), capacity, now).target).toBe('actions/jobs/158454722156/rerun')
  for (const patch of [{ runner_name: 'Mac' }, { steps: [{}] }, { labels: ['ubuntu-latest'] }]) {
    expect(planRetry(run, history({ ...job, ...patch }), capacity, now).target).toBeUndefined()
  }
  for (const message of [
    'The operation was canceled.',
    'Canceling since a higher priority waiting request exists'
  ]) {
    expect(
      planRetry({ ...run, conclusion: 'cancelled' }, history(job), () => [{ message }], now).target
    ).toBeUndefined()
  }
})
it('preserves a real failure alone, alongside a cancellation or before an empty startup', () => {
  const failure = {
    ...job,
    id: 2,
    runner_name: 'Mac',
    steps: [{ conclusion: 'failure' }],
    conclusion: 'failure'
  }
  for (const jobs of [history(failure), history(job, failure)]) {
    expect(planRetry(run, jobs, capacity, now).target).toBeUndefined()
    expect(
      planRetry({ ...run, run_attempt: 2, conclusion: 'startup_failure' }, jobs, capacity, now)
        .target
    ).toBeUndefined()
  }
})
it('recovers the empty third attempt of #296 only after a capacity cancellation', () => {
  const startup = { ...run, run_attempt: 3, conclusion: 'startup_failure' }
  const jobs = history(job, { ...job, id: 158473070434, run_attempt: 2 })
  expect(planRetry(startup, jobs, capacity, now).target).toBe('actions/runs/51294794595/rerun')
  expect(planRetry(startup, history(), capacity, now).target).toBeUndefined()
  expect(planRetry(startup, jobs, () => [], now).target).toBeUndefined()
  expect(planRetry({ ...startup, run_attempt: 7 }, jobs, capacity, now).target).toBeUndefined()
  expect(planRetry(startup, jobs, capacity, now + 14400000).target).toBeUndefined()
})
it('requires an open PR at the original head even when the run has no linked PRs', () => {
  const head = { sha: run.head_sha, ref: run.head_branch, repo: run.head_repository }
  expect(matchesPr(run, { state: 'open', head })).toBe(true)
  expect(matchesPr(run, { state: 'closed', head })).toBe(false)
  expect(matchesPr(run, { state: 'open', head: { ...head, sha: 'new' } })).toBe(false)
})
it('covers PR workflows with Mac runners, including matrices and local reusable workflows', () => {
  const workflows = new Map(
    readdirSync('.github/workflows')
      .filter((file) => /\.ya?ml$/.test(file))
      .map((file) => {
        const path = `.github/workflows/${file}`
        return [path, parse(readFileSync(path, 'utf8'))]
      })
  )
  function usesMac(workflow) {
    return Object.values(workflow.jobs).some((job) => {
      if (job.if === "github.event_name != 'pull_request'") {
        return false
      }
      const called = workflows.get(job.uses?.replace(/^\.\//, ''))
      return (
        /macos-/i.test(JSON.stringify([job['runs-on'], job.strategy?.matrix])) ||
        (called && usesMac(called))
      )
    })
  }
  const paths = [...workflows]
    .filter(([, workflow]) => {
      const on = workflow.on
      return (
        (typeof on === 'string' || Array.isArray(on)
          ? [on].flat().includes('pull_request')
          : Object.hasOwn(on, 'pull_request')) && usesMac(workflow)
      )
    })
    .map(([path]) => path)
  expect(paths.sort()).toEqual([...prWorkflows].sort())
  const names = workflows.get('.github/workflows/apimes-mac-queue.yml').on.workflow_run.workflows
  expect(names).toEqual(expect.arrayContaining(paths.map((path) => workflows.get(path).name)))
})
it('only clears a PR failure when its own job recovers', () => {
  const retry = { ...run, run_attempt: 2 }
  const mac = { ...job, name: 'mac', run_attempt: 2 }
  const failed = { name: 'tests', labels: ['windows-2022'], run_attempt: 1, conclusion: 'failure' }
  const passed = { ...failed, run_attempt: 2, conclusion: 'success' }
  const target = (...rows) => planRetry(retry, history(mac, failed, ...rows), capacity, now).target
  expect(target(passed)).toBe('actions/jobs/158454722156/rerun')
  expect(target({ ...passed, labels: ['ubuntu-latest'] })).toBeUndefined()
  expect(target({ ...failed, conclusion: 'success' }, passed)).toBeUndefined()
  expect(target({ ...passed, conclusion: 'failure' })).toBeUndefined()
})
it('reads every attempt of a long run in small pages', () => {
  const all = Array.from({ length: 161 }, (_, id) => ({ id, run_attempt: 1 + Math.floor(id / 23) }))
  const serve = (total) => (path) => {
    const query = new URLSearchParams(path.split('?')[1])
    const size = Number(query.get('per_page'))
    if (size > 50) {
      throw new Error('HTTP 502')
    }
    expect(query.get('filter')).toBe('all')
    const page = Number(query.get('page') ?? 1)
    return JSON.stringify({
      jobs: all.slice((page - 1) * size, page * size),
      total_count: total(page)
    })
  }
  expect(
    jobHistory(
      run,
      serve(() => 161)
    )
  ).toEqual({ jobs: all, total_count: 161 })
  // Jobs added or missing mid-read must look incomplete, never like a full history.
  for (const total of [(page) => (page < 3 ? 161 : 184), () => 184]) {
    const partial = jobHistory(run, serve(total))
    expect(partial.jobs.length).not.toBe(partial.total_count)
  }
})
it('retries transient reads a bounded number of times and never repeats a write', () => {
  const failure = (stderr) => Object.assign(new Error(stderr), { stderr })
  const bad = failure('gh: Server Error (HTTP 502)')
  const attempt = (errors, args = [], clock = () => 0) => {
    let calls = 0
    const exec = () => {
      const error = errors[calls++]
      if (error) {
        throw error
      }
      return 'ok'
    }
    let result
    try {
      result = createApi(exec, () => {}, clock)('actions/runs/1', ...args)
    } catch (error) {
      result = error
    }
    return { result, calls }
  }
  expect(attempt([bad])).toEqual({ result: 'ok', calls: 2 })
  expect(attempt([bad], ['--paginate', '--slurp'])).toEqual({ result: 'ok', calls: 2 })
  for (const message of [
    'read: connection reset by peer',
    'stream error: stream ID 1; CANCEL; received from peer'
  ]) {
    expect(attempt([failure(message)])).toEqual({ result: 'ok', calls: 2 })
  }
  expect(attempt([bad, bad, bad, bad])).toEqual({ result: bad, calls: 3 })
  const missing = failure('gh: Not Found (HTTP 404)')
  expect(attempt([missing])).toEqual({ result: missing, calls: 1 })
  const times = [0, 120_000]
  expect(attempt([bad], [], () => times.shift())).toEqual({ result: bad, calls: 1 })
  for (const args of [
    ['--method', 'POST'],
    ['-f', 'ref=main']
  ]) {
    expect(attempt([bad], args)).toEqual({ result: bad, calls: 1 })
  }
})
