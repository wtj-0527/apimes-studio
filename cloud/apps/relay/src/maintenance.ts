import { maintenanceHost } from './process-lifecycle/listen-host.js'
// Run inside the service environment before invoking the service manager.
const check = process.argv[2] === 'check-sealed'
const restarted = process.argv[2] === 'check-restarted'
const command = check || restarted ? 'status' : process.argv[2]
const secret = process.env.APIMES_STUDIO_RELAY_MAINTENANCE_SECRET
if (!secret || !command || !['pause', 'status', 'prepare'].includes(command)) {
  throw new Error('expected maintenance secret and pause|status|prepare (resume via guarded-action.sh)')
}
const response = await fetch(
  `http://${maintenanceHost(process.env)}:${Number(process.env.PORT || 8080)}/v1/admin/maintenance/${command}`,
  {
    method: 'POST',
    redirect: 'error',
    headers: { authorization: `Bearer ${secret}` },
    signal: AbortSignal.timeout(5000)
  }
)
const state = (await response.json()) as {
  ready?: boolean
  sealed?: boolean
  generation?: string
  admission?: string
  paused?: boolean
}
console.log(JSON.stringify(state))
if (
  !response.ok ||
  ((check || command === 'prepare') && !(state.sealed && state.ready)) ||
  ((check || restarted) &&
    (!process.argv[3] || state.generation !== process.argv[3] || !process.argv[4])) ||
  (check && state.admission !== process.argv[4]) ||
  (restarted &&
    (!state.paused ||
      state.sealed !== false ||
      !state.admission ||
      state.admission === process.argv[4]))
) {
  process.exitCode = 1
}
