import { appendFileSync, readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'

export function retryable(run, job, notes, now) {
  return (
    run.run_attempt < 4 &&
    now - Date.parse(run.created_at) < 6 * 3600000 &&
    job.name === 'macos' &&
    unassigned(job, run.run_attempt, notes)
  )
}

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

const windowMs = 4 * 3600000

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
  const age = now - Date.parse(run.created_at)
  if (!(age >= 0 && age < windowMs) || !(run.run_attempt < 7)) {
    return {
      stop: 'Retry limit reached (7 attempts or 4 hours). Check the workflow and runner availability before retrying manually.'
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

function retryPr(event, repository, api) {
  const get = (path) => JSON.parse(api(path))
  const path = `actions/runs/${event.id}`
  const report = (message) => {
    const line = `Run ${event.id}, attempt ${event.run_attempt}: ${message}`
    console.log(line)
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${line}\n\n`)
  }
  const history = get(`${path}/jobs?filter=all&per_page=100`)
  const plan = planRetry(event, history, (id) => get(`check-runs/${id}/annotations`), Date.now())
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

if (process.argv[2] === '--retry') {
  const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8')).workflow_run
  const api = (path, ...args) =>
    execFileSync('gh', ['api', `repos/${process.env.GITHUB_REPOSITORY}/${path}`, ...args], {
      encoding: 'utf8',
      maxBuffer: 32 * 1024 * 1024
    })
  const repository = process.env.GITHUB_REPOSITORY
  if (process.env.GITHUB_EVENT_NAME === 'schedule') {
    const since = new Date(Date.now() - windowMs).toISOString()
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
    retryRelease(event, api)
  }
}

function retryRelease(event, api) {
  const path = `actions/runs/${event.id}`
  const run = JSON.parse(api(path))
  if (
    run.status === 'completed' &&
    run.run_attempt === event.run_attempt &&
    run.head_sha === event.head_sha
  ) {
    const { jobs } = JSON.parse(api(`${path}/jobs?filter=latest&per_page=100`))
    const job = jobs.find((item) => item.name === 'macos')
    if (job && jobs.some((item) => item.name === 'publish' && item.conclusion === 'success')) {
      const notes = JSON.parse(api(`check-runs/${job.id}/annotations`))
      if (retryable(run, job, notes, Date.now())) {
        console.log(`Retrying unassigned macos job ${job.id} for ${run.head_sha}`)
        api(`actions/jobs/${job.id}/rerun`, '--method', 'POST')
      }
    }
  }
}
