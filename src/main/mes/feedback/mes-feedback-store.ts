// Mes fork layer: the settings store the feedback lane reads the APIMes device key from. Set at
// startup (cheap: no feedback code loads until feedback is sent); read by mes-feedback.ts.
import type { ApimesSettingsStore } from '../apimes/apimes-routing-settings'

let feedbackStore: ApimesSettingsStore | null = null

export function setMesFeedbackStore(store: ApimesSettingsStore | null): void {
  feedbackStore = store
}

export function mesFeedbackStore(): ApimesSettingsStore | null {
  return feedbackStore
}
