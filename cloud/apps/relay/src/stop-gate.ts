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
  peers: z
    .record(
      z.string().regex(/^[a-z][a-z0-9]{0,30}$/),
      z.object({
        pending: z.boolean(),
        disabled: z.boolean(),
        receipt: receipt.nullish()
      })
    )
    .optional(),
  peerReceipt: receipt.nullish()
})
type State = z.infer<typeof status>
const setting = (name: string) => z.string().min(1).parse(process.env[`APIMES_STUDIO_RELAY_${name}`])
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

async function inspect(node: string | false, command = 'status', admission?: string) {
  const prefix = node ? `${node.toUpperCase()}_` : ''
  const port = z.coerce
    .number()
    .int()
    .positive()
    .max(65535)
    .parse(node ? setting(`${prefix}LOCAL_PORT`) : process.env.PORT || 8080)
  const state = status.parse(
    await read(
      `http://${node ? '127.0.0.1' : maintenanceHost(process.env)}:${port}/v1/admin/maintenance/${command}`,
      setting(`${prefix}MAINTENANCE_SECRET`),
      'POST',
      admission
    )
  )
  if (
    state.generation !== setting(`${prefix}JOURNAL_GENERATION`) ||
    (node ? state.topology !== 'forwarder' || state.cell !== node : state.topology === 'forwarder')
  ) {
    throw new Error('wrong maintenance target')
  }
  return state
}

async function verify(state: State, node: string | false) {
  const last = receipt.parse(state.receipt)
  const query = new URLSearchParams({
    cell: state.cell,
    generation: state.generation,
    sequence: String(last.sequence)
  })
  const url = setting('REPORT_URL').replace(/\/$/, '')
  const stored = receipt.parse(
    await read(
      `${url}/receipt?${query}`,
      setting(node ? `${node.toUpperCase()}_BATCH_SECRET` : 'BATCH_SECRET'),
      'GET'
    )
  )
  if (last.cell !== state.cell || last.generation !== state.generation || !isDeepStrictEqual(last, stored)) {
    throw new Error('website receipt mismatch')
  }
  console.error(JSON.stringify(stored))
}

async function prepare(node: string | false) {
  let state = await inspect(node)
  const admission = state.admission
  while (state.paused && !state.ready) {
    await wait(1000)
    state = await inspect(node)
  }
  if (!state.paused || state.admission !== admission) {
    throw new Error('maintenance not paused or cancelled')
  }
  await verify(state, node)
  const prepared = await inspect(node, 'prepare')
  if (!prepared.ready || !isDeepStrictEqual(prepared, { ...state, sealed: true })) {
    throw new Error('prepare failed')
  }
  return prepared
}

const target = z
  .string()
  .regex(/^[a-z][a-z0-9]{0,30}$/)
  .parse(process.argv[2])
if (process.argv[3] === 'resume') {
  const node = target === 'primary' ? false : target
  const before = await inspect(node)
  const after = await inspect(node, 'resume', before.admission)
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
if (
  target !== 'primary' &&
  (!paired || !(primary.peers ? Object.hasOwn(primary.peers, target) : target === 'hk'))
) {
  throw new Error('scheduler required')
}
const ids =
  target !== 'primary'
    ? [target]
    : !paired
      ? []
      : primary.peers
        ? Object.keys(primary.peers).filter((id) => !primary.peers![id]!.disabled)
        : primary.forwarderDisabled
          ? []
          : ['hk']
const remotes = new Map<string, State>()
for (const id of ids) {
  remotes.set(id, await prepare(id))
}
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
  !isDeepStrictEqual(Object.keys(primary.peers ?? {}), Object.keys(current.peers ?? {})) ||
  Object.entries(primary.peers ?? {}).some(([id, p]) => p.disabled !== current.peers?.[id]?.disabled)
) {
  throw new Error('relay inventory changed')
}
for (const [id, remote] of remotes) {
  const peer = current.peers?.[id]
  if (
    (peer ? peer.pending : current.pendingPeer) ||
    !isDeepStrictEqual(peer ? peer.receipt : current.peerReceipt, remote.receipt) ||
    !isDeepStrictEqual(await inspect(id), remote)
  ) {
    throw new Error('forwarder confirmation missing or changed')
  }
}
console.log((target === 'primary' ? local : remotes.get(target))!.admission)
