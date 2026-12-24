// Reviewed 2026-12-24 against the CLI audit in docs/apimes/FORK.md. Remove after verifying a fix.
// This list affects only the compatibility badge. Installation remains available.
export const knownIncompatiblePlugins: ReadonlySet<string> = new Set([
  // Checks fixed CLI paths before invoking the command, bypassing Studio's adapter.
  'ellebam.context-meter',
  // Both read legacy orca-runtime.json directly instead of using the CLI adapter.
  'joneszeng.orchestra',
  'rolottr.auto-collapse'
])
