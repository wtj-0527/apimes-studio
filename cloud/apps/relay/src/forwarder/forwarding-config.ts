import type { ForwarderTiming } from './forwarder-protocol.js'

export type ForwardingConfig = {
  /** The other relay's origin. */
  url: string
  key: string
  timing?: Partial<ForwarderTiming>
} & (
  | { side: 'scheduler' }
  | {
      side: 'forwarder'
      /** Directory holding the machine's rx_bytes and tx_bytes. */
      trafficDir: string
    }
)

function origin(value: string, name: string): string {
  const url = new URL(value)
  const local = url.hostname === '127.0.0.1' || url.hostname === 'localhost'
  if (url.origin !== value.replace(/\/$/, '') || (url.protocol !== 'https:' && !local)) {
    throw new Error(`${name} must be an https origin`)
  }
  return url.origin
}

/** Undefined when neither side is configured: the relay then works alone, as it always did. */
export function readForwardingConfig(env: NodeJS.ProcessEnv): ForwardingConfig | undefined {
  const pair = (urlName: string, keyName: string) => {
    const url = env[urlName]
    const key = env[keyName]
    if (!url && !key) {
      return undefined
    }
    if (!url || !key || key.length < 32) {
      throw new Error(`${urlName} and ${keyName} (32 characters or more) go together`)
    }
    return { url: origin(url, urlName), key }
  }
  const scheduler = pair('APIMES_STUDIO_RELAY_FORWARDER_URL', 'APIMES_STUDIO_RELAY_FORWARDER_KEY')
  const forwarder = pair('APIMES_STUDIO_RELAY_FORWARD_TO', 'APIMES_STUDIO_RELAY_FORWARD_KEY')
  if (scheduler && forwarder) {
    throw new Error('a relay cannot both have a forwarder and be one')
  }
  if (scheduler) {
    return { side: 'scheduler', ...scheduler }
  }
  if (!forwarder) {
    return undefined
  }
  const trafficDir = env.APIMES_STUDIO_RELAY_FORWARD_TRAFFIC_DIR
  if (!trafficDir) {
    throw new Error('APIMES_STUDIO_RELAY_FORWARD_TRAFFIC_DIR is needed to count traffic')
  }
  return { side: 'forwarder', ...forwarder, trafficDir }
}
