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
  function schedule(delay: number) {
    clearTimeout(timer)
    timer = setTimeout(() => void check(), delay)
    timer.unref?.()
  }
  function sync() {
    const next = getActiveOrcaSessionAccount()
    const caps = getActiveCloudCapabilities()
    const end = caps?.studioPlan?.expiresAt
    const use = caps?.flags['relay.use']
    const plan = JSON.stringify([end, use])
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
    if (previousPlan === plan) {
      return
    }
    previousPlan = plan
    failures = 0
    clearTimeout(timer)
    if (!end && use !== false) {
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
    const end = caps.studioPlan?.expiresAt
    if (!allowed) {
      if (end) {
        schedule(60000)
      }
      return
    }
    if (!end) {
      return
    }
    // Use the service's clock after a refresh, even when the local clock is behind.
    schedule(Math.max(15000, Math.min(2_147_000_000, end - caps.refreshedAt)))
  }
  const unsubscribe = onTeamCapabilitiesInvalidated(sync)
  sync()

  return {
    resume: () => {
      if (getActiveCloudCapabilities()?.studioPlan?.expiresAt || failures) {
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
