import type { AppCheckStatus } from './app-attestation'
// APIMes fork layer: the relay client's view of the APIMes app token, kept free of native imports so
// transport code (and its tests) never loads the attestation module. app-attestation-runtime.ts
// registers the real source at startup; until then there is no token.

type AppTokenSource = {
  token: () => string | null
  refresh: (force?: boolean) => void | Promise<void>
  status?: () => AppCheckStatus
  // This install's lasting random id (phone-install-id.ts); null until loaded.
  installId?: () => string | null
}

let source: AppTokenSource | null = null

export function setAppTokenSource(next: AppTokenSource | null): void {
  source = next
}

/** The current app token, or null. */
export function currentAppToken(): string | null {
  return source?.token() ?? null
}

/** Asks for a token for the next dial (rate-limited by the source). */
export function requestAppToken(networkChanged = false): void {
  void source?.refresh(networkChanged && appCheckStatus() === 'network failure')
}

/** This install's lasting random id, or null (not loaded yet). */
export function currentPhoneInstallId(): string | null {
  return source?.installId?.() ?? null
}

export function appCheckStatus(): AppCheckStatus {
  return source?.status?.() ?? 'not started'
}

// Two 6s waits leave 13s of the 25s pairing deadline for sockets and the status probe.
export function waitForAppToken(force = false): Promise<void> | undefined {
  if (!source || currentAppToken()) {
    return
  }
  let timer: ReturnType<typeof setTimeout>
  return Promise.race([
    source.refresh(force),
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, 6000)
    })
  ]).finally(() => clearTimeout(timer))
}
