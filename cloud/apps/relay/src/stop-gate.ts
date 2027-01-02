import { maintenanceHost } from './process-lifecycle/listen-host.js'
// Run on the scheduler side, before starting any service manager deadline.
import { isDeepStrictEqual } from 'node:util'
import { setTimeout as wait } from 'node:timers/promises'
import { z } from 'zod'

const receipt = z.strictObject({
  version: z.literal(1),
  cell: z.string(),
  generation: z.string(),
  sequence: z.number().int().positive(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  day: z.iso.date()
})
const status = z.object({
  topology: z.enum(['scheduler', 'forwarder', 'standalone']),
  generation: z.string().min(1),
  cell: z.string().min(1),
  admission: z.uuid(),
  pid: z.number().int().positive(),
  paused: z.boolean(),
  ready: z.boolean(),
  sealed: z.boolean(),
  pendingPeer: z.boolean(),
  forwarderDisabled: z.boolean().default(false),
  receipt: receipt.nullish(),
  peerReceipt: receipt.nullish()
})
type State = z.infer<typeof status>
const setting = (name: string) =>
  z.string().min(1).parse(process.env[`APIMES_STUDIO_RELAY_${name}`])
async function read(url: string, secret: string, method: string, admission?: string) {
  const response = await fetch(url, {
    method,
    redirect: 'error',
    headers: {
      authorization: `Bearer ${secret}`,
      ...(admission && { 'x-relay-admission': admission })
    },
    signal: AbortSignal.timeout(5000)
  })
  if (response.status !== 200) {
    throw new Error(`maintenance check failed (${response.status})`)
  }
  return response.json()
}

async function inspect(hk: boolean, command = 'status', admission?: string) {
  const prefix = hk ? 'HK_' : ''
  const port = z.coerce
    .number()
    .int()
    .positive()
    .max(65535)
    .parse(hk ? setting('HK_LOCAL_PORT') : process.env.PORT || 8080)
  const state = status.parse(
    await read(
      `http://${hk ? '127.0.0.1' : maintenanceHost(process.env)}:${port}/v1/admin/maintenance/${command}`,
      setting(`${prefix}MAINTENANCE_SECRET`),
      'POST',
      admission
    )
  )
  if (
    state.generation !== setting(`${prefix}JOURNAL_GENERATION`) ||
    (hk ? state.topology !== 'forwarder' || state.cell !== 'hk' : state.topology === 'forwarder')
  ) {
    throw new Error('wrong maintenance target')
  }
  return state
}

async function verify(state: State, hk: boolean) {
  const last = receipt.parse(state.receipt)
  const query = new URLSearchParams({
    cell: state.cell,
    generation: state.generation,
    sequence: String(last.sequence)
  })
  const url = setting('REPORT_URL').replace(/\/$/, '')
  const stored = receipt.parse(
    await read(`${url}/receipt?${query}`, setting(hk ? 'HK_BATCH_SECRET' : 'BATCH_SECRET'), 'GET')
  )
  if (
    last.cell !== state.cell ||
    last.generation !== state.generation ||
    !isDeepStrictEqual(last, stored)
  ) {
    throw new Error('website receipt mismatch')
  }
  console.error(JSON.stringify(stored))
}

async function prepare(hk: boolean) {
  let state = await inspect(hk)
  const admission = state.admission
  while (state.paused && !state.ready) {
    await wait(1000)
    state = await inspect(hk)
  }
  if (!state.paused || state.admission !== admission) {
    throw new Error('maintenance not paused or cancelled')
  }
  await verify(state, hk)
  const prepared = await inspect(hk, 'prepare')
  if (!prepared.ready || !isDeepStrictEqual(prepared, { ...state, sealed: true })) {
    throw new Error('prepare failed')
  }
  return prepared
}

const target = z.enum(['primary', 'hk']).parse(process.argv[2])
if (process.argv[3] === 'resume') {
  const hk = target === 'hk'
  const before = await inspect(hk)
  const after = await inspect(hk, 'resume', before.admission)
  if (after.paused || after.sealed) {
    throw new Error('resume refused')
  }
  process.exit(0)
}
const primary = await inspect(false)
if (
  target === 'primary' &&
  (!primary.paused ||
    (process.env.RELAY_EXPECTED_PID && primary.pid !== Number(process.env.RELAY_EXPECTED_PID)))
) {
  throw new Error('primary must be paused and match the service process')
}
const paired = primary.topology === 'scheduler'
if (target === 'hk' && !paired) {
  throw new Error('scheduler required')
}
const skipForwarder = target === 'primary' && primary.forwarderDisabled
const remote = paired && !skipForwarder ? await prepare(true) : undefined
const local = target === 'primary' ? await prepare(false) : undefined
const current = await inspect(false)
if (
  primary.admission !== current.admission ||
  primary.pid !== current.pid ||
  primary.topology !== current.topology ||
  primary.forwarderDisabled !== current.forwarderDisabled ||
  (local && !isDeepStrictEqual(current, local))
) {
  throw new Error('primary changed after prepare')
}
if (
  remote &&
  (current.pendingPeer ||
    !isDeepStrictEqual(current.peerReceipt, remote.receipt) ||
    !isDeepStrictEqual(await inspect(true), remote))
) {
  throw new Error('forwarder confirmation missing or changed')
}
console.log((target === 'primary' ? local : remote)!.admission)
