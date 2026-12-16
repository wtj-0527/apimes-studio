// The host's account service's capability refresh, for a connector mint that changed them (the Studio
// free trial it started). Set by whichever process owns the account: the desktop or orcad.
let refresh: (() => Promise<unknown>) | null = null

export function setConnectorAccountRefresh(next: (() => Promise<unknown>) | null): void {
  refresh = next
}

export function refreshConnectorAccount(): void {
  void refresh?.().catch((error: unknown) =>
    console.warn('[connector] could not refresh the account after starting its trial', error)
  )
}
