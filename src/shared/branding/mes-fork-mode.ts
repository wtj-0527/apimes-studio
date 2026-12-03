// Upstream Orca's own test suite asserts upstream copy ("Update Orca ...") and upstream hosted
// endpoints. Rather than editing hundreds of upstream tests (and conflicting on every upstream
// merge), the unit-test setup switches the Mes layers into "upstream mode" for those suites.
// Mes tests turn it off again to verify Mes behavior. Production never sees the flag: it is only
// honored while Vitest is running.

const UPSTREAM_TEST_MODE = Symbol.for('mes.upstreamTestMode')

type FlagHost = { [UPSTREAM_TEST_MODE]?: boolean }

function runningUnderVitest(): boolean {
  return typeof process !== 'undefined' && Boolean(process.env?.VITEST)
}

/** True when Mes branding and hosted-service replacements apply (always, outside tests). */
export function isMesForkActive(): boolean {
  return !(runningUnderVitest() && (globalThis as FlagHost)[UPSTREAM_TEST_MODE] === true)
}

/** Test-only: upstream suites run with the Mes layers off; Mes suites turn them back on. */
export function setMesUpstreamTestMode(on: boolean): void {
  ;(globalThis as FlagHost)[UPSTREAM_TEST_MODE] = on
}
