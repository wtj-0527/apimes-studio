import { appendFileSync, readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { onMain } from './desktop-nightly.mjs'

function unassigned(job, attempt, notes) {
  return (
    job.run_attempt === attempt &&
    job.conclusion === 'cancelled' &&
    !job.runner_name &&
    job.steps?.length === 0 &&
    notes.some((note) => note.message.includes('The job was not acquired by Runner of type hosted'))
  )
}

export const prWorkflows = [
  'bun-aot-macos-runtime',
  'claude-keychain',
  'computer-macos-native',
  'node-server-tests',
  'journal-file-lock',
  'performance-contracts',
  'pi-provider-runtime',
  'pi-owner-runtime',
  'rust-native',
  'zcode-credential-contract'
].map((name) => `.github/workflows/${name}.yml`)

const prWindowHours = 4
const releaseWindowHours = 6
const releasePath = '.github/workflows/apimes-release.yml'

function candidate(run, repository) {
  return (
    run.event === 'pull_request' &&
    run.head_repository?.full_name === repository &&
    prWorkflows.includes(run.path) &&
    run.status === 'completed' &&
    ['failure', 'cancelled', 'startup_failure'].includes(run.conclusion)
  )
}

function latestJobs({ jobs, total_count }, attempt) {
  if (
    jobs.length !== total_count ||
    jobs.some(
      ({ run_attempt }) =>
        !Number.isInteger(run_attempt) || run_attempt < 1 || run_attempt > attempt
    )
  ) {
    return
  }
  const groups = new Map()
  for (const job of jobs) {
    const key = job.name ? JSON.stringify([job.name, [...(job.labels ?? [])].sort()]) : job
    const group = groups.get(key) ?? []
    group.push(job)
    groups.set(key, group)
  }
  return [...groups.values()].flatMap((group) => {
    const attempts = group.map((job) => job.run_attempt)
    // A partial rerun cannot identify which identical sibling it replaced.
    if (new Set(attempts).size !== group.length) {
      return group
    }
    const latest = Math.max(...attempts)
    return group.filter((job) => job.run_attempt === latest)
  })
}

export function planRetry(run, history, notes, now) {
  const release = run.path === releasePath
  // GitHub gives up on a Mac after about 15 minutes, so 24 attempts fill the release window.
  const attempts = release ? 24 : 7
  const hours = release ? releaseWindowHours : prWindowHours
  const age = now - Date.parse(run.created_at)
  if (!(age >= 0 && age < hours * 3600000) || !(run.run_attempt < attempts)) {
    return {
      stop: `Retry limit reached (${attempts} attempts or ${hours} hours). Check the workflow and runner availability before retrying manually.`
    }
  }
  const jobs = latestJobs(history, run.run_attempt)
  if (!jobs || jobs.some((job) => !['success', 'skipped', 'cancelled'].includes(job.conclusion))) {
    return { stop: 'Incomplete history or a real failure. Leaving this run unchanged.' }
  }
  const startup = run.conclusion === 'startup_failure'
  const current = jobs.filter((job) => job.run_attempt === run.run_attempt)
  if (release && !['failure', 'cancelled'].includes(run.conclusion)) {
    return { stop: 'Release cannot be retried.' }
  }
  if (startup && current.length) {
    return { stop: 'Startup failure has jobs.' }
  }
  // Only recover an empty startup after a confirmed capacity cancellation.
  const attempt = startup ? Math.max(...jobs.map((job) => job.run_attempt)) : run.run_attempt
  const cancelled = jobs.filter(
    (job) => job.run_attempt === attempt && job.conclusion === 'cancelled'
  )
  if (
    !cancelled.length ||
    !cancelled.every(
      (job) =>
        job.labels?.some((label) => /^macos-/i.test(label)) &&
        unassigned(job, attempt, notes(job.id))
    )
  ) {
    return { stop: 'No confirmed Mac capacity cancellation.' }
  }
  if (release) {
    const published = history.jobs.some(
      (job) => job.name === 'publish' && job.conclusion === 'success'
    )
    if (published) {
      if (cancelled.length !== 1 || cancelled[0].name !== 'macos') {
        return { stop: 'Only macos can be retried after publication.' }
      }
    } else if (!jobs.some((job) => job.name === 'publish' && job.conclusion === 'skipped')) {
      return { stop: 'Cannot confirm publication was skipped.' }
    }
  }
  if (startup) {
    return { target: `actions/runs/${run.id}/rerun` }
  }
  return {
    target:
      cancelled.length === 1
        ? `actions/jobs/${cancelled[0].id}/rerun`
        : `actions/runs/${run.id}/rerun-failed-jobs`
  }
}

export function matchesPr(run, pr) {
  return (
    pr.state === 'open' &&
    pr.head.sha === run.head_sha &&
    pr.head.ref === run.head_branch &&
    pr.head.repo?.full_name === run.head_repository.full_name &&
    (!run.pull_requests?.length || run.pull_requests.some((item) => item.number === pr.number))
  )
}

export function jobHistory(run, api) {
  const jobs = []
  for (let page = 1, expected; ; page++) {
    // GitHub times out (502) on 100-job pages of runs with many attempts.
    const { jobs: rows, total_count } = JSON.parse(
      api(`actions/runs/${run.id}/jobs?filter=all&per_page=30&page=${page}`)
    )
    expected ??= total_count
    if (total_count !== expected) {
      // Pages shifted mid-read; report an incomplete history so callers leave the run alone.
      return { jobs: [], total_count }
    }
    jobs.push(...rows)
    if (!rows.length || jobs.length >= total_count) {
      return { jobs, total_count }
    }
  }
}

function loadRetryPlan(run, api, history = jobHistory(run, api)) {
  return planRetry(
    run,
    history,
    (id) => JSON.parse(api(`check-runs/${id}/annotations`)),
    Date.now()
  )
}

function retryPr(event, repository, api) {
  const get = (path) => JSON.parse(api(path))
  const path = `actions/runs/${event.id}`
  const report = (message) => {
    const line = `Run ${event.id}, attempt ${event.run_attempt}: ${message}`
    console.log(line)
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${line}\n\n`)
  }
  const plan = loadRetryPlan(event, api)
  if (!plan.target) {
    return report(plan.stop)
  }
  const prs = get(`commits/${event.head_sha}/pulls`).filter((pr) => matchesPr(event, pr))
  if (prs.length !== 1) {
    return report('No unique open PR at this head.')
  }
  const run = get(path)
  if (
    !candidate(run, repository) ||
    run.run_attempt !== event.run_attempt ||
    run.head_sha !== event.head_sha ||
    run.conclusion !== event.conclusion ||
    !matchesPr(run, get(`pulls/${prs[0].number}`))
  ) {
    return report('Run or PR changed.')
  }
  api(plan.target, '--method', 'POST')
  report(`Requested ${plan.target} for PR #${prs[0].number}.`)
}

export function nextNotarizationHop(run, api) {
  const hop = Number(/^Mac notarization hop (\d+)$/.exec(run.display_title)?.[1])
  if (run.status !== 'completed' || run.conclusion !== 'failure' || !(hop < 72)) {
    return
  }
  const history = jobHistory(run, api)
  const jobs = latestJobs(history, run.run_attempt)
  if (!jobs) {
    return
  }
  const promotion = jobs.filter((job) => /^promote-stapled( |$)/.test(job.name))
  const staples = jobs.filter((job) => /^staple( |$)/.test(job.name))
  if (
    !jobs.some((job) => job.name === 'notarize' && job.conclusion === 'success') ||
    jobs.some((job) => job.name === 'continue-check' && job.conclusion !== 'skipped') ||
    history.jobs.some(
      (job) => /^promote-stapled( |$)/.test(job.name) && job.conclusion === 'success'
    ) ||
    !promotion.some((job) => job.run_attempt === run.run_attempt) ||
    promotion.some((job) => job.conclusion !== 'skipped') ||
    !staples.some((job) => job.conclusion === 'cancelled') ||
    !staples.every(
      (job) =>
        job.conclusion === 'success' ||
        (job.conclusion === 'cancelled' &&
          job.labels?.some((label) => /^macos-/i.test(label)) &&
          unassigned(job, run.run_attempt, JSON.parse(api(`check-runs/${job.id}/annotations`))))
    )
  ) {
    return
  }
  return latestHop(run, hop, api)
}

export function latestHop(run, hop, api) {
  if (!Number.isInteger(hop) || hop < 0 || hop >= 72) {
    return
  }
  const [latest] = JSON.parse(
    api('actions/workflows/apimes-mac-notarize.yml/runs?branch=main&per_page=1')
  ).workflow_runs
  if (
    latest?.id === run.id &&
    latest.run_attempt === run.run_attempt &&
    latest.status === run.status &&
    latest.conclusion === run.conclusion
  ) {
    return hop + 1
  }
}

// transient_upload in release-upload.sh, plus resets seen on slow job lists.
const networkError =
  /connection (reset|refused|timed out)|error connecting to|i\/o timeout|TLS handshake timeout|context deadline exceeded|temporary failure in name resolution|no such host|network is unreachable|broken pipe|\bEOF\b|http2: stream closed|stream error:/i

function transient(error) {
  const status = /\bHTTP (\d{3})\b/.exec(error.stderr)?.[1]
  return status
    ? ['502', '503', '504'].includes(status)
    : error.code === 'ETIMEDOUT' || networkError.test(error.stderr)
}

const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)

export function createApi(exec = execFileSync, sleep = pause, now = Date.now) {
  // Shared by every read, to stay inside the workflow's timeout-minutes: 5.
  const retryUntil = now() + 180_000
  return (path, ...args) => {
    // Any other argument can make gh send a write, which must never be repeated.
    const read = args.every((arg) => ['--paginate', '--slurp'].includes(arg))
    for (let attempt = 1; ; attempt++) {
      try {
        return exec('gh', ['api', `repos/${process.env.GITHUB_REPOSITORY}/${path}`, ...args], {
          encoding: 'utf8',
          maxBuffer: 32 * 1024 * 1024,
          ...(read && { timeout: 60_000 })
        })
      } catch (error) {
        if (!read || attempt === 3 || now() >= retryUntil || !transient(error)) {
          throw error
        }
        console.error(`Retrying ${path} after attempt ${attempt} of 3 failed`)
        sleep(attempt * 2000)
      }
    }
  }
}

const api = createApi()

function dispatchNotarization(hop) {
  if (hop) {
    api(
      'actions/workflows/apimes-mac-notarize.yml/dispatches',
      '-f',
      'ref=main',
      '-f',
      `inputs[hop]=${hop}`
    )
  } else {
    console.log('No further notarization check requested.')
  }
}

if (process.argv[2] === '--continue-notarization') {
  const run = {
    id: Number(process.env.GITHUB_RUN_ID),
    run_attempt: Number(process.env.GITHUB_RUN_ATTEMPT),
    status: 'in_progress',
    conclusion: null
  }
  dispatchNotarization(latestHop(run, Number(process.env.HOP), api))
}

if (process.argv[2] === '--retry') {
  const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8')).workflow_run
  const repository = process.env.GITHUB_REPOSITORY
  if (process.env.GITHUB_EVENT_NAME === 'schedule') {
    const since = new Date(Date.now() - prWindowHours * 3600000).toISOString()
    const pages = JSON.parse(
      api(
        `actions/runs?event=pull_request&status=completed&created=%3E%3D${since}&per_page=100`,
        '--paginate',
        '--slurp'
      )
    )
    for (const page of pages) {
      for (const item of page.workflow_runs) {
        if (candidate(item, repository)) {
          try {
            retryPr(item, repository, api)
          } catch (error) {
            console.error(`Could not process run ${item.id}`, error)
            process.exitCode = 1
          }
        }
      }
    }
  } else if (event.path === '.github/workflows/apimes-mac-notarize.yml') {
    dispatchNotarization(nextNotarizationHop(event, api))
  } else if (event.event === 'pull_request') {
    if (candidate(event, repository)) {
      retryPr(event, repository, api)
    }
  } else {
    const plan = releaseRetry(event, api)
    if (plan?.target) {
      console.log(`Retrying ${plan.target}`)
      api(plan.target, '--method', 'POST')
    } else if (plan) {
      console.log(plan.stop)
      appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${plan.stop}\n\n`)
    }
  }
}

export function releaseRetry(event, api) {
  const path = `actions/runs/${event.id}`
  const run = JSON.parse(api(path))
  if (
    run.path === releasePath &&
    run.status === 'completed' &&
    run.run_attempt === event.run_attempt &&
    run.head_sha === event.head_sha
  ) {
    if (run.event !== 'push' || run.head_branch !== 'main') {
      return loadRetryPlan(run, api)
    }
    return nightlyRetry(run, api)
  }
}

function sameAttempt(a, b) {
  return (
    a?.id === b.id &&
    a.run_attempt === b.run_attempt &&
    a.head_sha === b.head_sha &&
    a.status === b.status &&
    a.conclusion === b.conclusion
  )
}

function nightlyRetry(run, api) {
  const latest = () =>
    JSON.parse(api(`actions/workflows/${run.workflow_id}/runs?event=push&branch=main&per_page=1`))
      .workflow_runs[0]
  const check = () => {
    const current = latest()
    if (current.run_number > run.run_number) {
      return {
        stop: `Run #${run.run_number} was superseded by main push #${current.run_number} (${current.id}).`
      }
    }
    if (!sameAttempt(current, run)) {
      return { stop: 'Nightly attempt changed.' }
    }
  }
  const stopped = check()
  if (stopped) {
    return stopped
  }
  const plan = loadRetryPlan(run, api)
  if (!plan.target) {
    return plan
  }
  if (!onMain(run.head_sha, api)) {
    return { stop: `Commit ${run.head_sha} is no longer on main.` }
  }
  return check() ?? plan
}
