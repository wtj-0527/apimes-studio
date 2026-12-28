import { defineFixture } from '../../../../component-fixtures/component-fixture'
import type { BrowserPasskeyHandoffImport } from '../../../../../../shared/browser/prompts/browser-passkey-handoff'
import { BrowserPasskeyHandoffBanner } from './BrowserPasskeyHandoffBanner'
import type { BrowserPasskeyHandoffPhase } from './browser-passkey-handoff-state'

const noop = (): void => {}
const CHROME: BrowserPasskeyHandoffImport = {
  site: 'github.com',
  browserLabel: 'Google Chrome',
  browserFamily: 'chrome'
}

function banner(
  phase: BrowserPasskeyHandoffPhase,
  signInImport: BrowserPasskeyHandoffImport = CHROME,
  passkeyPending = true
): React.JSX.Element {
  return (
    <BrowserPasskeyHandoffBanner
      signInImport={signInImport}
      phase={phase}
      passkeyPending={passkeyPending}
      onImport={noop}
      onCancelPasskey={noop}
      onDismiss={noop}
    />
  )
}

export const waiting = defineFixture({ width: 760, render: () => banner({ kind: 'waiting' }) })
export const waitingNarrow = defineFixture({
  width: 360,
  render: () => banner({ kind: 'waiting' })
})
export const importing = defineFixture({ width: 760, render: () => banner({ kind: 'importing' }) })
export const noLogin = defineFixture({ width: 760, render: () => banner({ kind: 'no-login' }) })
export const noNewLogin = defineFixture({
  width: 760,
  render: () => banner({ kind: 'no-new-login' })
})
export const noNewLoginNarrow = defineFixture({
  width: 360,
  render: () => banner({ kind: 'no-new-login' })
})
export const failed = defineFixture({
  width: 760,
  render: () =>
    banner({ kind: 'failed', reason: 'Google Chrome encryption key access was denied.' })
})
export const refused = defineFixture({
  width: 760,
  render: () => banner({ kind: 'refused' }, CHROME, false)
})
export const unsupported = defineFixture({
  width: 760,
  render: () =>
    banner({ kind: 'waiting' }, { site: 'github.com', browserLabel: 'Orion', browserFamily: null })
})
export const unknownBrowser = defineFixture({
  width: 760,
  render: () =>
    banner({ kind: 'waiting' }, { site: 'github.com', browserLabel: null, browserFamily: null })
})
