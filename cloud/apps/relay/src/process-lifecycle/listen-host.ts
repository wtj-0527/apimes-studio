import { isIP } from 'node:net'

/**
 * Where the relay listens; undefined is every interface. The relay that schedules sits behind a proxy
 * on its own machine, so only that machine reaches it. A forwarder's proxy is another container.
 */
export function listenHost(
  env: NodeJS.ProcessEnv,
  role: 'combined' | 'director' | 'cell',
  isForwarder: boolean
): string | undefined {
  const host = env.APIMES_STUDIO_RELAY_LISTEN_HOST
  if (!host) {
    return role === 'combined' && !isForwarder ? '127.0.0.1' : undefined
  }
  if (!isIP(host)) {
    throw new Error('APIMES_STUDIO_RELAY_LISTEN_HOST must be an IP address')
  }
  return host
}

export function maintenanceHost(env: NodeJS.ProcessEnv): string {
  const host = listenHost(env, 'combined', false)
  if (!host || host === '0.0.0.0') {
    return '127.0.0.1'
  }
  return isIP(host) === 6 ? `[${host === '::' ? '::1' : host}]` : host
}
