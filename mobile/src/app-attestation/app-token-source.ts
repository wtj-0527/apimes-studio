import { isTransientAppCheck, type AppCheckStatus } from './app-attestation'
// APIMes fork layer: the relay client's view of the APIMes app token, kept free of native imports so
// transport code (and its tests) never loads the attestation module. app-attestation-runtime.ts
// registers the real source at startup; until then there is no token.

type AppTokenSource = {
  token: () => string | null
  refresh: (force?: boolean) => void | Promise<void>
  status?: () => AppCheckStatus
  retrying?: () => boolean
  lastFailure?: () => { status: AppCheckStatus; at: number } | null
  subscribe?: (listener: () => void) => () => void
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
  void source?.refresh(networkChanged && isTransientAppCheck(appCheckStatus()))
}

/** This install's lasting random id, or null (not loaded yet). */
export function currentPhoneInstallId(): string | null {
  return source?.installId?.() ?? null
}

export function appCheckStatus(): AppCheckStatus {
  return source?.status?.() ?? 'not started'
}

/** The check's status for a connection report, with this launch's last failure even after recovery. */
export function appCheckReport(): string {
  const failure = source?.lastFailure?.()
  return failure
    ? `${appCheckStatus()} (last failure: ${failure.status} at ${new Date(failure.at).toISOString()})`
    : appCheckStatus()
}

/** The check may still succeed on its own, so a relay refusal for want of a token is no error yet. */
export function appCheckRetrying(): boolean {
  return source?.retrying?.() ?? false
}

export function subscribeAppCheck(listener: () => void): () => void {
  return source?.subscribe?.(listener) ?? (() => {})
}

// Two 6s waits leave 13s of the 25s pairing deadline for sockets and the status probe.
export function waitForAppToken(force = false): Promise<void> | undefined {
  if (!source || currentAppToken()) {
    return
  }
  let timer: ReturnType<typeof setTimeout>
  let unsubscribe = () => {}
  return Promise.race([
    source.refresh(force),
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, 6000)
      // A stored token near expiry is usable while its renewal is still running.
      unsubscribe = subscribeAppCheck(() => {
        if (currentAppToken()) {
          resolve()
        }
      })
    })
  ]).finally(() => {
    clearTimeout(timer)
    unsubscribe()
  })
}

/** Holds a relay dial (6s at most) while the check runs: without a token the relay only refuses it. */
export function appTokenBeforeDial(): Promise<void> | undefined {
  if (!source || currentAppToken()) {
    return
  }
  void source.refresh(false)
  if (!appCheckRetrying()) {
    return
  }
  return new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timer)
      unsubscribe()
      resolve()
    }
    const timer = setTimeout(finish, 6000)
    const unsubscribe = subscribeAppCheck(() => {
      if (currentAppToken() || !appCheckRetrying()) {
        finish()
      }
    })
  })
}
