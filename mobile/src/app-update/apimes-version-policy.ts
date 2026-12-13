import { useSyncExternalStore } from 'react'
import {
  compareAppVersions,
  isValidAppVersion
} from '../../../src/shared/app-lifecycle/identity/app-version'
import { APIMES_APP_POLICY_URL } from '../../../src/shared/apimes/apimes/apimes-update-required'

// APIMes fork layer: APIMes can require a minimum app version (admin page 「Studio App」 > 版本策略).
// The phone has no APIMes identity of its own, so it reads the public policy on launch and when it
// comes back to the foreground, and blocks with an update screen while it is too old. Offline or
// unreadable: the app keeps working.

type Fetch = typeof fetch
export type PolicyPlatform = 'android' | 'ios'

const CHECK_TIMEOUT_MS = 8000
/** The server caches the policy for 5 minutes; checking more often only costs requests. */
const MIN_CHECK_GAP_MS = 5 * 60_000

/** The minimum version the policy body sets for this platform; null when none. */
export function policyMinimum(body: unknown, platform: PolicyPlatform): string | null {
  if (typeof body !== 'object' || body === null) {
    return null
  }
  const value =
    platform === 'ios'
      ? 'min_ios' in body
        ? body.min_ios
        : undefined
      : 'min_android' in body
        ? body.min_android
        : undefined
  return typeof value === 'string' && isValidAppVersion(value.trim()) ? value.trim() : null
}

/** The minimum this install falls below, or null when it may keep running. */
export function requiredMinimum(minimum: string | null, installed: string | null): string | null {
  if (!minimum || !installed || !isValidAppVersion(installed)) {
    return null
  }
  return compareAppVersions(installed, minimum) < 0 ? minimum : null
}

export type VersionPolicyDeps = {
  platform: PolicyPlatform
  installedVersion: string | null
  fetch: Fetch
  now: () => number
  subscribeForeground: (onForeground: () => void) => () => void
}

export type VersionPolicyGate = {
  start: () => void
  check: () => Promise<void>
  subscribe: (listener: () => void) => () => void
  /** The minimum version this install must update to; null while it may keep running. */
  getSnapshot: () => string | null
}

export function createVersionPolicyGate(deps: VersionPolicyDeps): VersionPolicyGate {
  const listeners = new Set<() => void>()
  let required: string | null = null
  let lastCheck = Number.NEGATIVE_INFINITY
  let inFlight: Promise<void> | null = null
  let started = false

  const set = (next: string | null): void => {
    if (next !== required) {
      required = next
      for (const listener of listeners) {
        listener()
      }
    }
  }

  const run = async (): Promise<void> => {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), CHECK_TIMEOUT_MS)
    try {
      const reply = await deps.fetch(APIMES_APP_POLICY_URL, { signal: controller.signal })
      if (!reply.ok) {
        return
      }
      const minimum = policyMinimum(await reply.json(), deps.platform)
      set(requiredMinimum(minimum, deps.installedVersion))
    } catch {
      // Offline or APIMes unreachable: keep the last answer.
    } finally {
      clearTimeout(timer)
    }
  }

  const check = (): Promise<void> => {
    if (inFlight) {
      return inFlight
    }
    lastCheck = deps.now()
    inFlight = run().finally(() => {
      inFlight = null
    })
    return inFlight
  }

  return {
    start() {
      if (started) {
        return
      }
      started = true
      void check()
      deps.subscribeForeground(() => {
        if (deps.now() - lastCheck >= MIN_CHECK_GAP_MS) {
          void check()
        }
      })
    },
    check,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    getSnapshot: () => required
  }
}

export function useRequiredMinimum(gate: VersionPolicyGate): string | null {
  return useSyncExternalStore(gate.subscribe, gate.getSnapshot)
}
