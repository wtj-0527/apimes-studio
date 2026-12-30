// Alias the native background time for Vitest: nothing suspends a test, so there is no time to ask for.
export const holdBackgroundTime = (): (() => void) => () => {}
