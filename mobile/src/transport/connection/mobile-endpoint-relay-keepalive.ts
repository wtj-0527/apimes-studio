// App-wide Android setting: one foreground service keeps every host's Relay alive, so it is not per-host state.
let keepAlive = false

export function isRelayKeepAliveEnabled(): boolean {
  return keepAlive
}

export function setRelayKeepAliveEnabled(enabled: boolean): void {
  keepAlive = enabled
}

export type RelayForegroundServiceInput = {
  platform: string
  enabled: boolean
  appActive: boolean
  relayConnected: boolean
}

export function shouldRunRelayForegroundService(input: RelayForegroundServiceInput): boolean {
  return input.platform === 'android' && input.enabled && !input.appActive && input.relayConnected
}
