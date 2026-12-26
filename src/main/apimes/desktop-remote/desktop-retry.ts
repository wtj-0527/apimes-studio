export function createDesktopRetry(
  signal: AbortSignal,
  state: () => {
    online: boolean
    paired: boolean
    dialing: boolean
    busy: boolean
    active?: string
    preferred?: string
    migration: boolean
  },
  recover: (force: boolean, upgrade: boolean, suspect?: boolean) => void
) {
  let timer: NodeJS.Timeout | undefined
  let retries = 0
  let upgrades = 0
  let urgent: { upgrade: boolean; suspect: boolean } | undefined
  function plan() {
    clearTimeout(timer)
    timer = undefined
    const s = state()
    if (signal.aborted) {
      return
    }
    if (!s.online || !s.paired) {
      // Both report their return, but a missed report must not strand the session.
      timer = setTimeout(plan, s.active ? 5000 : 1000)
      return
    }
    if (s.dialing || s.busy) {
      timer = setTimeout(plan, 250)
      return
    }
    if (urgent) {
      timer = setTimeout(() => {
        const next = urgent
        urgent = undefined
        recover(true, next!.upgrade, next!.suspect)
      }, 0)
      return
    }
    if (!s.active) {
      const d = 250 * 2 ** Math.min(retries, 4)
      timer = setTimeout(() => recover(false, false), d + Math.random() * d * 0.2)
      return
    }
    if (s.migration && s.active !== s.preferred) {
      timer = setTimeout(
        () => recover(true, true),
        60000 * 2 ** Math.min(upgrades, 1) + Math.random() * 5000
      )
    }
  }
  return {
    plan,
    request(upgrade: boolean, suspect = false) {
      if (suspect && urgent) {
        return
      }
      urgent = { upgrade, suspect }
      plan()
    },
    recovered() {
      if (urgent?.suspect) {
        urgent = undefined
        plan()
      }
    },
    connected() {
      urgent = undefined
      retries = 0
      upgrades = 0
      plan()
    },
    wake() {
      retries = 0
      upgrades = 0
    },
    finished(upgrade: boolean) {
      const s = state()
      if (!s.active) {
        retries++
      } else if (upgrade && s.active !== s.preferred) {
        upgrades++
      }
      plan()
    },
    clear() {
      clearTimeout(timer)
      timer = undefined
      urgent = undefined
    }
  }
}
