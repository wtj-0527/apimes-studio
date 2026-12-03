// Upstream Orca's own test suite asserts upstream copy ("Update Orca ...") and upstream hosted
// endpoints. Rather than editing hundreds of upstream tests (and conflicting on every upstream
// merge), the unit-test setup switches the Mes layers into "upstream mode" for those suites.
// Mes tests turn it off again to verify Mes behavior. Production never sees the flag: it is only
// honored while Vitest is running.

// Kept on globalThis (not a module variable) so suites that call vi.resetModules() still see it.
declare global {
  var __mesUpstreamTestMode: boolean | undefined
}

function runningUnderVitest(): boolean {
  return typeof process !== 'undefined' && Boolean(process.env?.VITEST)
}

/** True when Mes branding and hosted-service replacements apply (always, outside tests). */
export function isMesForkActive(): boolean {
  return !(runningUnderVitest() && globalThis.__mesUpstreamTestMode === true)
}

/** Test-only: upstream suites run with the Mes layers off; Mes suites turn them back on. */
export function setMesUpstreamTestMode(on: boolean): void {
  globalThis.__mesUpstreamTestMode = on
}
