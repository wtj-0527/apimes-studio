import { getAppEnvironment, hasAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import type { Store } from '../persistence/loading-store/store'
import {
  cachedRolloutConfig,
  loadCachedRolloutConfig,
  resolveRolloutFlag
} from '../updater/rollout/rollout-flags'

/** Fixed for this launch. `APIMES_STUDIO_SETTINGS_FILE` (1 or 0) overrides the rollout on one machine. */
export async function settingsFileEnabled(store: Pick<Store, 'getSettings'>): Promise<boolean> {
  const override = process.env.APIMES_STUDIO_SETTINGS_FILE
  if (override === '1' || override === '0') {
    return override === '1'
  }
  if (!hasAppEnvironment()) {
    return false
  }
  await loadCachedRolloutConfig()
  return resolveRolloutFlag('settings-file', {
    config: cachedRolloutConfig(),
    appVersion: getAppEnvironment().getVersion(),
    installId: store.getSettings().telemetry?.installId ?? null
  })
}

