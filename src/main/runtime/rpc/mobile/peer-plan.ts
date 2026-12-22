import type { OrcaAccountService } from '../../../orca-profiles/orca-account-service'
import {
  getActiveCloudCapabilities,
  getActiveOrcaSessionAccount,
  onTeamCapabilitiesInvalidated
} from '../../../orca-profiles/cloud-auth/active-team-capabilities'
import { setPeerAccess } from './peer-session'

export function watchPeerPlan(account: Pick<OrcaAccountService, 'refreshAuth'>) {
  let owner: string | null = null
  let generation = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  let failures = 0
  let busy = false
  let stopped = false
  let previousPlan = ''
  let knownEnd: number | undefined
  let overdueChecks = 0
  function schedule(delay: number) {
    clearTimeout(timer)
    timer = setTimeout(() => void check(), delay)
    timer.unref?.()
  }
  function sync() {
    const next = getActiveOrcaSessionAccount()
    const caps = getActiveCloudCapabilities()
    const use = caps?.flags['relay.use']
    if (next !== owner) {
      generation++
      busy = false
      failures = 0
      if (owner) {
        setPeerAccess(false)
      }
      if (next && use === undefined) {
        setPeerAccess(true)
      }
      knownEnd = undefined
      overdueChecks = 0
      owner = next
      previousPlan = ''
    }
    if (!owner) {
      clearTimeout(timer)
      return
    }
    if (use === true) {
      setPeerAccess(true)
    }
    // A partial capability reply cannot cancel this account's pending expiry check.
    knownEnd = caps?.studioPlan?.expiresAt ?? knownEnd
    const plan = JSON.stringify([knownEnd, use])
    if (previousPlan === plan) {
      return
    }
    previousPlan = plan
    overdueChecks = 0
    failures = 0
    clearTimeout(timer)
    if (!knownEnd && use !== false) {
      return
    }
    if (!busy) {
      schedule(0)
    }
  }
  async function check() {
    if (stopped || busy || !owner) {
      return
    }
    const token = generation
    busy = true
    clearTimeout(timer)
    const result = await account.refreshAuth({ notifyUnchanged: false }).catch(() => null)
    if (stopped || token !== generation) {
      return
    }
    busy = false
    if (owner !== getActiveOrcaSessionAccount()) {
      sync()
      return
    }
    const caps =
      result?.status === 'refreshed' && result.auth.cloud?.userId === owner
        ? result.auth.capabilities
        : undefined
    const allowed = caps?.flags['relay.use']
    if (allowed === undefined || !caps) {
      schedule(Math.min(45000, 5000 * 2 ** Math.min(failures++, 4)))
      return
    }
    failures = 0
    setPeerAccess(allowed)
    knownEnd = caps.studioPlan?.expiresAt ?? knownEnd
    if (!allowed) {
      if (knownEnd) {
        schedule(60000)
      }
      return
    }
    if (!knownEnd) {
      return
    }
    // Use the service's clock after a refresh, even when the local clock is behind.
    const remaining = knownEnd - caps.refreshedAt
    if (remaining <= 0) {
      schedule(Math.min(900000, 60000 * 2 ** Math.min(4, overdueChecks++)))
      return
    }
    overdueChecks = 0
    schedule(Math.max(1000, Math.min(2_147_000_000, remaining)))
  }
  const unsubscribe = onTeamCapabilitiesInvalidated(sync)
  sync()

  return {
    resume: () => {
      if (knownEnd || failures) {
        void check()
      }
    },
    stop: () => {
      stopped = true
      clearTimeout(timer)
      unsubscribe()
    }
  }
}
