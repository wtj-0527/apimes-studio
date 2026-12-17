import { createHash } from 'node:crypto'
import { visit } from 'jsonc-parser'
export function upstreamEvidence(source, name) {
  const lines = source.split(/\r?\n/)
  const evidence = {}
  const url = new RegExp(
    `^https://github\\.com/stablyai/${name}/(?:issues/[1-9]\\d*(?:#issuecomment-\\d+)?|pull/[1-9]\\d*|actions/runs/[1-9]\\d*)$`
  )
  let invalid = false
  visit(
    source,
    {
      onError() {
        invalid = true
      },
      onLiteralValue(value, offset, length, line, column, getPath) {
        const path = getPath()
        if (
          path.length !== 4 ||
          path[0] !== 'gates' ||
          !Number.isInteger(path[1]) ||
          path[2] !== 'motivatingLinks' ||
          !Number.isInteger(path[3]) ||
          !url.test(value)
        ) {
          return
        }
        const text = lines[line]?.trim().replace(/,$/, '')
        if (
          text === JSON.stringify(value) ||
          text === `"motivatingLinks": [${JSON.stringify(value)}]`
        ) {
          evidence[line + 1] = 'upstream-evidence'
        }
      }
    },
    { allowTrailingComma: true }
  )
  return invalid ? {} : evidence
}

export const timingFiles = new Set(
  [
    'baseline-2026-07-02T07-23-46-933Z',
    'fix-a-b-2026-07-02T07-46-58-178Z',
    'fix-abd-2026-07-02T07-51-00-936Z',
    'fix-abdf-2026-07-02T07-59-11-820Z'
  ].map((id) => `tests/tools/benchmarks/results/terminal-perf-${id}.json`)
)

// ad1e58d966 predates spawn timings. Only the linked workspace and PTY fields are evidence.
const historicalFile =
  'tests/tools/benchmarks/results/terminal-perf-baseline-2026-07-02T07-23-46-933Z.json'
const historicalDigest = '6a4054c3d7bdf537382034ff101856e03282aca3e818789bbcfb5d973c3fa513'

export function timingEvidence(bytes, name, path) {
  const historical = path === historicalFile
  if (historical && createHash('sha256').update(bytes).digest('hex') !== historicalDigest) {
    return {}
  }
  const source = bytes.toString('utf8')
  let data
  try {
    data = JSON.parse(source)
  } catch {
    return {}
  }
  const timings = historical ? [] : data?.ptySpawnTimings
  const logs = data?.appLogsTail
  const samples = data?.scenarios?.['workspace-switch']?.samples
  const sessions = data?.finalDiagnostics?.ptySessions?.value
  if (!historical && !timings?.length) {
    return {}
  }
  if (
    !Array.isArray(timings) ||
    ![logs, samples, sessions].every((v) => Array.isArray(v) && v.length)
  ) {
    return {}
  }
  const workspace = new RegExp(
    `^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}::C:/Users/[a-zA-Z0-9_-]+/AppData/Local/Temp/${name}-termperf-[A-Za-z0-9]{6}/(?:repo|wt-one|wt-two)$`
  )
  const roots = new Set()
  const ids = new Set()
  for (const sample of samples) {
    const tree = sample?.worktreeId
    const id = sample?.ptyId
    if (
      typeof tree !== 'string' ||
      !workspace.test(tree) ||
      typeof id !== 'string' ||
      !id.startsWith(`${tree}@@`) ||
      !/^[a-f0-9]{8}$/.test(id.slice(tree.length + 2)) ||
      !sessions.some((session) => session?.id === id)
    ) {
      return {}
    }
    roots.add(tree)
    ids.add(id)
  }
  const logged = logs
    .map((x) => x?.line)
    .filter((s) => typeof s === 'string' && s.startsWith('[pty-spawn-timing]'))
  if (logged.length !== timings.length) {
    return {}
  }
  const measured = new Set()
  for (const [index, timing] of timings.entries()) {
    if (logged[index] !== timing) {
      return {}
    }
    const match =
      /^\[pty-spawn-timing\] id=((\S+)@@[a-f0-9]{8}) total=\d+ms preflight=\d+ms auth=\d+ms host_env=\d+ms options=\d+ms provider_spawn=\d+ms daemon=(?:true|false) reattach=(?:true|false)$/.exec(
        timing
      )
    if (!match || !roots.has(match[2]) || measured.has(match[1])) {
      return {}
    }
    measured.add(match[1])
  }
  if (!historical && ![...ids].every((id) => measured.has(id))) {
    return {}
  }
  const active = data.finalDiagnostics.activePane?.ptyId
  const tree = data.finalDiagnostics.activeWorktreeId
  const activeMatches = ids.has(active) && roots.has(tree) && active.startsWith(`${tree}@@`)
  const lines = source.split(/\r?\n/)
  const result = {}
  const keys = new Set()
  let invalid = false
  visit(source, {
    onObjectProperty(key, offset, length, line, column, getPath) {
      const address = JSON.stringify([...getPath(), key])
      if (keys.has(address)) {
        invalid = true
      }
      keys.add(address)
    },
    onLiteralValue(value, offset, length, line, column, getPath) {
      const path = getPath()
      const field = path.map((k) => (typeof k === 'number' ? '[]' : k)).join('.')
      const last = path.at(-1)
      const valid =
        (field === 'ptySpawnTimings.[]' && typeof last === 'number' && timings[last] === value) ||
        (field === 'appLogsTail.[].line' &&
          typeof path[1] === 'number' &&
          logged.includes(value)) ||
        (field === 'scenarios.workspace-switch.samples.[].worktreeId' && roots.has(value)) ||
        (field === 'scenarios.workspace-switch.samples.[].ptyId' && ids.has(value)) ||
        (field === 'finalDiagnostics.ptySessions.value.[].id' && ids.has(value)) ||
        (field === 'finalDiagnostics.activeWorktreeId' && activeMatches && value === tree) ||
        (field === 'finalDiagnostics.activePane.ptyId' && activeMatches && value === active) ||
        (field === 'finalDiagnostics.ptyIdsByTabId.[]' && activeMatches && value === active)
      if (!valid || path.some((k) => typeof k === 'string' && (k.includes('.') || k === '[]'))) {
        return
      }
      const prefix = typeof last === 'string' ? `${JSON.stringify(last)}: ` : ''
      if (lines[line].trim().replace(/,$/, '') === prefix + JSON.stringify(value)) {
        result[line + 1] = historical ? 'historical-session-id' : 'timing-evidence'
      }
    }
  })
  return invalid ? {} : result
}
