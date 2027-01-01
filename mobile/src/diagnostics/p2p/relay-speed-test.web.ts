import type { testRelaySpeed as nativeTest } from './relay-speed-test'

export type { RelaySpeed } from './relay-speed-test'

/** The web app reaches computers through its page, so it has no relay of its own to measure. */
export const testRelaySpeed: typeof nativeTest = async () => ({ ok: false, reason: 'down' })
