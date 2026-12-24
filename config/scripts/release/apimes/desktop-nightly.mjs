import { execFileSync } from 'node:child_process'
import { appendFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'

const workflow = 'actions/workflows/apimes-release.yml/runs?event=push&branch=main'
const api = (path, ...args) =>
  execFileSync('gh', ['api', `repos/${process.env.GITHUB_REPOSITORY}/${path}`, ...args], {
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024
  })

export function currentNightly(number, sha, request = api) {
  if (!Number.isSafeInteger(number) || !/^[0-9a-f]{12}([0-9a-f]{28})?$/.test(sha)) {
    throw new Error('Invalid nightly identity')
  }
  const [latest] = JSON.parse(request(`${workflow}&per_page=1`)).workflow_runs
  const head = JSON.parse(request('git/ref/heads/main')).object.sha
  return latest.run_number <= number && head.startsWith(sha)
}

// The caller holds apimes-download-writer, so none of these runs can be writing.
export async function supersede(number, sha, request = api) {
  if (!currentNightly(number, sha, request)) {
    return false
  }
  const older = new Set()
  for (const status of ['requested', 'waiting', 'pending', 'queued', 'in_progress']) {
    const pages = JSON.parse(
      request(`${workflow}&status=${status}&per_page=100`, '--paginate', '--slurp')
    )
    for (const { workflow_runs: runs } of pages) {
      for (const run of runs) {
        if (
          run.event === 'push' &&
          run.head_branch === 'main' &&
          run.run_number < number &&
          run.status !== 'completed'
        ) {
          older.add(run.id)
        }
      }
    }
  }
  for (const id of older) {
    const path = `actions/runs/${id}`
    try {
      request(`${path}/cancel`, '--method', 'POST')
    } catch (error) {
      if (JSON.parse(request(path)).status !== 'completed') {
        throw error
      }
    }
  }
  // Cancellation is asynchronous. Let the old runners exit before admitting the template.
  while (older.size) {
    for (const id of older) {
      if (JSON.parse(request(`actions/runs/${id}`)).status === 'completed') {
        older.delete(id)
      }
    }
    if (older.size) {
      await delay(5000)
    }
  }
  return currentNightly(number, sha, request)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , mode, version, commit] = process.argv
  const number = Number(process.env.GITHUB_RUN_NUMBER)
  if (mode === 'apple') {
    console.log(currentNightly(Number(version.split('.').at(-1)), commit))
  } else {
    if (!['writer', 'supersede'].includes(mode)) {
      throw new Error('Unknown nightly check')
    }
    const current = await (mode === 'supersede' ? supersede : currentNightly)(
      number,
      process.env.GITHUB_SHA
    )
    appendFileSync(process.env.GITHUB_OUTPUT, `current=${current}\n`)
  }
}
