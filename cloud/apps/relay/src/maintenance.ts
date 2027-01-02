// Run inside the service environment before invoking the service manager.
const check = process.argv[2] === 'check-sealed'
const command = check ? 'status' : process.argv[2]
const secret = process.env.APIMES_STUDIO_RELAY_MAINTENANCE_SECRET
if (!secret || !command || !['resume', 'pause', 'status', 'prepare'].includes(command)) {
  throw new Error('expected maintenance secret and pause|status|prepare|resume')
}
const response = await fetch(
  `http://127.0.0.1:${Number(process.env.PORT || 8080)}/v1/admin/maintenance/${command}`,
  {
    method: 'POST',
    redirect: 'error',
    headers: { authorization: `Bearer ${secret}` },
    signal: AbortSignal.timeout(5000)
  }
)
const state = (await response.json()) as { ready?: boolean; sealed?: boolean; generation?: string }
console.log(JSON.stringify(state))
if (
  !response.ok ||
  ((check || command === 'prepare') && !(state.sealed && state.ready)) ||
  (check && (!process.argv[3] || state.generation !== process.argv[3]))
) {
  process.exitCode = 1
}
