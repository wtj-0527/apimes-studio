import { app } from 'electron'

import { DISABLED_CHROMIUM_FEATURES } from './chromium-policy/disabled-chromium-features'

export function configureDisabledChromiumFeatures(): void {
  const existing = app.commandLine.getSwitchValue('disable-features')
  let features: readonly string[] = DISABLED_CHROMIUM_FEATURES
  if (existing) {
    const extra = existing
      .split(',')
      .map((feature) => feature.trim())
      .filter(Boolean)
    features = [...new Set([...features, ...extra])]
  }
  app.commandLine.appendSwitch('disable-features', features.join(','))
}
