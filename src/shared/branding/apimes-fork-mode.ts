// Upstream Orca's own test suite asserts upstream copy ("Update Orca ...") and upstream hosted
// endpoints. Rather than editing hundreds of upstream tests (and conflicting on every upstream
// merge), the unit-test setup switches the APIMes layers into "upstream mode" for those suites.
// APIMes tests turn it off again to verify APIMes behavior. Production never sees the flag: it is only
// honored while Vitest is running.

// Kept on globalThis (not a module variable) so suites that call vi.resetModules() still see it.
declare global {
  var __apimesUpstreamTestMode: boolean | undefined
}

function runningUnderVitest(): boolean {
  return typeof process !== 'undefined' && Boolean(process.env?.VITEST)
}

// Mirrored into the environment so worker threads and child processes a test starts (which get
// a fresh globalThis but inherit the environment) run in the same mode.
const UPSTREAM_TEST_MODE_ENV = 'APIMES_STUDIO_UPSTREAM_TEST_MODE'

function upstreamTestMode(): boolean {
  return globalThis.__apimesUpstreamTestMode ?? process.env?.[UPSTREAM_TEST_MODE_ENV] === '1'
}

/** True when APIMes branding and hosted-service replacements apply (always, outside tests). */
export function isApimesForkActive(): boolean {
  return !(runningUnderVitest() && upstreamTestMode())
}

/** Test-only: upstream suites run with the APIMes layers off; APIMes suites turn them back on. */
export function setApimesUpstreamTestMode(on: boolean): void {
  globalThis.__apimesUpstreamTestMode = on
  process.env[UPSTREAM_TEST_MODE_ENV] = on ? '1' : '0'
}
