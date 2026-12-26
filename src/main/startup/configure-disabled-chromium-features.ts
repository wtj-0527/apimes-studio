import { app } from 'electron'
import { disabledChromiumFeatures } from './chromium-policy/disabled-chromium-features'
import { isDesktopCoreOwnerBackend } from '../../shared/backend/desktop-core-owner-switch'
export function configureDisabledChromiumFeatures(): void {
  const existing = app.commandLine.getSwitchValue('disable-features')
  let features = disabledChromiumFeatures(isDesktopCoreOwnerBackend())
  if (existing) {
    const extra = existing
      .split(',')
      .map((feature) => feature.trim())
      .filter(Boolean)
    features = [...new Set([...features, ...extra])]
  }
  app.commandLine.appendSwitch('disable-features', features.join(','))
}
