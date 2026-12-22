import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'

export function retryable(run, job, notes, now) {
  return (
    run.run_attempt < 4 &&
    now - Date.parse(run.created_at) < 6 * 3600000 &&
    job.name === 'macos' &&
    job.run_attempt === run.run_attempt &&
    job.conclusion === 'cancelled' &&
    !job.runner_name &&
    job.steps?.length === 0 &&
    notes.some((note) => note.message.includes('The job was not acquired by Runner of type hosted'))
  )
}

if (process.argv[2] === '--retry') {
  const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8')).workflow_run
  const api = (path, ...args) =>
    execFileSync('gh', ['api', `repos/${process.env.GITHUB_REPOSITORY}/${path}`, ...args], {
      encoding: 'utf8'
    })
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
