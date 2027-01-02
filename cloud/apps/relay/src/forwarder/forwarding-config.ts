import { readFleet, nodeId, type FleetNode } from './fleet-config.js'
import type { ForwarderTiming } from './forwarder-protocol.js'

type SinglePeer = {
  nodes?: undefined
  url: string
  key: string
  timing?: Partial<ForwarderTiming>
}
export type ForwardingConfig =
  | { side: 'scheduler'; nodes: FleetNode[]; previous?: never }
  | (SinglePeer & {
      side: 'scheduler'
      previous?: { key: string; until: number }
      maxTrafficBytesPerSecond?: number
    })
  | (SinglePeer & {
      side: 'forwarder'
      cell?: string
      trafficDir: string
    })

function origin(value: string, name: string): string {
  const url = new URL(value)
  const local = url.hostname === '127.0.0.1' || url.hostname === 'localhost'
  if (url.origin !== value.replace(/\/$/, '') || (url.protocol !== 'https:' && !local)) {
    throw new Error(`${name} must be an https origin`)
  }
  return url.origin
}

const MIN_KEY_LENGTH = 32
const MAX_KEY_OVERLAP_MS = 7 * 24 * 60 * 60_000

function previousKey(env: NodeJS.ProcessEnv, current: string, now: number) {
  const key = env.APIMES_STUDIO_RELAY_FORWARDER_PREVIOUS_KEY
  if (!key || key === current) {
    return undefined
  }
  const until = Date.parse(env.APIMES_STUDIO_RELAY_FORWARDER_PREVIOUS_KEY_UNTIL ?? '')
  const usable = key.length >= MIN_KEY_LENGTH && until > now
  if (usable && until > now + MAX_KEY_OVERLAP_MS) {
    throw new Error('APIMES_STUDIO_RELAY_FORWARDER_PREVIOUS_KEY_UNTIL exceeds seven days')
  }
  console.warn(
    JSON.stringify({
      event: 'apimes_relay_forwarder_previous_key',
      accepted: usable,
      ...(Number.isNaN(until) ? {} : { until: new Date(until).toISOString() })
    })
  )
  return usable ? { key, until } : undefined
}

function trafficRate(env: NodeJS.ProcessEnv): number | undefined {
  const megabits = Number(env.APIMES_STUDIO_RELAY_FORWARDER_MAX_MBPS || Number.NaN)
  // Both directions count, so a full link moves twice its rated speed.
  return megabits > 0 && megabits <= 100_000 ? (megabits * 1_000_000 * 2) / 8 : undefined
}

/** Undefined when neither side is configured: the relay then works alone, as it always did. */
export function readForwardingConfig(env: NodeJS.ProcessEnv, now = Date.now()): ForwardingConfig | undefined {
  const pair = (urlName: string, keyName: string) => {
    const url = env[urlName]
    const key = env[keyName]
    if (!url && !key) {
      return undefined
    }
    if (!url || !key || key.length < MIN_KEY_LENGTH) {
      throw new Error(`${urlName} and ${keyName} (32 characters or more) go together`)
    }
    return { url: origin(url, urlName), key }
  }
  const scheduler = pair('APIMES_STUDIO_RELAY_FORWARDER_URL', 'APIMES_STUDIO_RELAY_FORWARDER_KEY')
  const forwarder = pair('APIMES_STUDIO_RELAY_FORWARD_TO', 'APIMES_STUDIO_RELAY_FORWARD_KEY')
  if (env.APIMES_STUDIO_RELAY_MULTI === '1') {
    if (scheduler || env.APIMES_STUDIO_RELAY_BATCH_V1 !== '1') {
      throw new Error('multi requires batch v1 and no legacy scheduler')
    }
    if (!forwarder) {
      const nodes = readFleet(env, now)
      return { side: 'scheduler', nodes }
    }
    if (env.APIMES_STUDIO_RELAY_NODES) {
      throw new Error('unexpected peer configuration')
    }
  }
  if (scheduler && forwarder) {
    throw new Error('a relay cannot both have a forwarder and be one')
  }
  if (scheduler) {
    return {
      side: 'scheduler',
      ...scheduler,
      previous: previousKey(env, scheduler.key, now),
      maxTrafficBytesPerSecond: trafficRate(env)
    }
  }
  if (!forwarder) {
    return undefined
  }
  const trafficDir = env.APIMES_STUDIO_RELAY_FORWARD_TRAFFIC_DIR
  if (!trafficDir) {
    throw new Error('APIMES_STUDIO_RELAY_FORWARD_TRAFFIC_DIR is needed to count traffic')
  }
  const multi = env.APIMES_STUDIO_RELAY_MULTI === '1'
  return {
    side: 'forwarder',
    ...forwarder,
    trafficDir,
    ...(multi ? { cell: nodeId.parse(env.APIMES_STUDIO_RELAY_CELL_ID) } : {})
  }
}
