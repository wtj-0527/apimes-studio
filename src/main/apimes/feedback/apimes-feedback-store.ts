// APIMes fork layer: the settings store the feedback lane reads the APIMes device key from. Set at
// startup (cheap: no feedback code loads until feedback is sent); read by apimes-feedback.ts.
import type { ApimesSettingsStore } from '../apimes/apimes-routing-settings'
import type { ApimesUsage } from '../../../shared/apimes/apimes/apimes-agent-routing'

let feedbackStore: ApimesSettingsStore | null = null

export function setApimesFeedbackStore(store: ApimesSettingsStore | null): void {
  feedbackStore = store
}

export function apimesFeedbackStore(): ApimesSettingsStore | null {
  return feedbackStore
}

// The desktop's Token Plan usage for the paired phone (RPC apimesAccount.usage). The reader uses
// Electron's network stack, so the desktop sets it at startup; orcad and the CLI never do.
let usageReader: (() => Promise<ApimesUsage | null>) | null = null

export function setApimesUsageReader(reader: (() => Promise<ApimesUsage | null>) | null): void {
  usageReader = reader
}

export function readStoredApimesUsage(): Promise<ApimesUsage | null> {
  return usageReader ? usageReader() : Promise.resolve(null)
}
