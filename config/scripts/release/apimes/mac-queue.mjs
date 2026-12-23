import { appendFileSync, readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'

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

export function planRetry(run, history, notes, now) {
  const release = run.path === releasePath
  const attempts = release ? 4 : 7
  const hours = release ? releaseWindowHours : prWindowHours
  const age = now - Date.parse(run.created_at)
  if (!(age >= 0 && age < hours * 3600000) || !(run.run_attempt < attempts)) {
    return {
      stop: `Retry limit reached (${attempts} attempts or ${hours} hours). Check the workflow and runner availability before retrying manually.`
    }
  }
  const { jobs, total_count } = history
  if (
    jobs.length !== total_count ||
    jobs.some(
      (job) => !job.run_attempt || !['success', 'skipped', 'cancelled'].includes(job.conclusion)
    )
  ) {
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
    const published = jobs.some((job) => job.name === 'publish' && job.conclusion === 'success')
    if (published) {
      if (cancelled.length !== 1 || cancelled[0].name !== 'macos') {
        return { stop: 'Only macos can be retried after publication.' }
      }
    } else if (!current.some((job) => job.name === 'publish' && job.conclusion === 'skipped')) {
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

function jobHistory(run, api) {
  return JSON.parse(api(`actions/runs/${run.id}/jobs?filter=all&per_page=100`))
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

export function nextNotarizationHop(run, hop, result, api) {
  if (!Number.isInteger(hop) || hop < 0 || hop >= 72) {
    return
  }
  if (result === 'failure' || result === 'cancelled') {
    const { jobs, total_count } = jobHistory(run, api)
    const promotion = jobs.filter((job) => /^promote-stapled( |$)/.test(job.name))
    const staples = jobs.filter(
      (job) => /^staple( |$)/.test(job.name) && job.run_attempt === run.run_attempt
    )
    if (
      jobs.length !== total_count ||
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
  } else if (!['success', 'skipped'].includes(result)) {
    return
  }
  const [latest] = JSON.parse(
    api('actions/workflows/apimes-mac-notarize.yml/runs?branch=main&per_page=1')
  ).workflow_runs
  if (
    latest?.id === run.id &&
    latest.run_attempt === run.run_attempt &&
    latest.status === 'in_progress'
  ) {
    return hop + 1
  }
}

const api = (path, ...args) =>
  execFileSync('gh', ['api', `repos/${process.env.GITHUB_REPOSITORY}/${path}`, ...args], {
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024
  })
if (process.argv[2] === '--continue-notarization') {
  const run = {
    id: Number(process.env.GITHUB_RUN_ID),
    run_attempt: Number(process.env.GITHUB_RUN_ATTEMPT)
  }
  const hop = nextNotarizationHop(run, Number(process.env.HOP), process.env.STAPLE_RESULT, api)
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
  const since = new Date(Date.now() - releaseWindowHours * 3600000).toISOString()
  const list = () => {
    const pages = JSON.parse(
      api(
        `actions/workflows/${run.workflow_id}/runs?event=push&branch=main&created=%3E%3D${since}&per_page=100`,
        '--paginate',
        '--slurp'
      )
    )
    return pages.flatMap((page) => page.workflow_runs).sort((a, b) => b.run_number - a.run_number)
  }
  const runs = list()
  const changed = { stop: 'Nightly queue changed or incomplete. Skipping retry.' }
  if (!runs.some((item) => sameAttempt(item, run))) {
    return changed
  }
  // A terminal failure can wake the most recent recoverable nightly it displaced.
  for (const [index, item] of runs.entries()) {
    const defer = { stop: `Deferring to nightly #${item.run_number}.` }
    if (item.status !== 'completed' || item.conclusion === 'success') {
      return defer
    }
    const history = jobHistory(item, api)
    if (history.jobs.length !== history.total_count) {
      return changed
    }
    const plan = loadRetryPlan(item, api, history)
    if (!plan.target) {
      if (history.jobs.some((job) => job.name === 'publish' && job.conclusion === 'success')) {
        return defer
      }
      continue
    }
    if (item.run_number > run.run_number) {
      return defer
    }
    const current = list()
    return runs.slice(0, index + 1).every((previous, i) => sameAttempt(current[i], previous))
      ? plan
      : changed
  }
  return { stop: 'No recoverable nightly in the retry window.' }
}
