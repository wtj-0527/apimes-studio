// Computers whose connection an Android foreground service keeps while the app is in the background.
// Apart from background-keep-alive.ts so transport code can ask without loading native modules.
export const backgroundKeptHosts = new Set<string>()

export function isKeptInBackground(hostId: string | undefined): boolean {
  return hostId !== undefined && backgroundKeptHosts.has(hostId)
}

export function isAnyHostKeptInBackground(): boolean {
  return backgroundKeptHosts.size > 0
}
