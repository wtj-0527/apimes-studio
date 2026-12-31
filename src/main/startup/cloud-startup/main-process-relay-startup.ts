import { join } from 'node:path'
import { app } from 'electron'
import { resolveObservabilityConsent } from '../../observability/index'
import { getLogsDirectory } from '../../observability/logs-directory'
import { openDesktopLinkHistory } from '../../observability/desktop-link-history'
import { openRelayHistory } from '../../observability/relay-history'
import { getProfileUserDataPath } from '../../orca-profiles/profile-storage-paths'
import type { OrcaRuntimeRpcServer } from '../../runtime/rpc/server/runtime-rpc'
import { currentApimesKey } from '../../apimes/apimes/apimes-cloud-account'
import { installRelayHost } from '../../runtime/mobile-cloud-relay/relay-host-install'
import { publishDesktopRelayStatus } from './main-process-relay-status'
import { letsSameAccountIn } from '#shared/settings/apimes-global-settings'
import { mainProcessState as state } from '../main-process-state'
import { isMainProcessCloudFenced } from './cloud-lifecycle'

/**
 * The desktop's or Electron `orca serve`'s relay, as this process's own Orca account, so phones
 * reach it without a direct path. Register before proxy readiness; the install waits for it.
 */
export function startMainProcessRelayService(runtimeRpc: OrcaRuntimeRpcServer): void {
  if (isMainProcessCloudFenced()) {
    return
  }
  if (resolveObservabilityConsent().localFileEnabled) {
    void openRelayHistory(join(getLogsDirectory(), 'relay-history.json'))
    void openDesktopLinkHistory(join(getLogsDirectory(), 'desktop-link-history.json'))
  }
  state.core.relayHost = installRelayHost({
    runtimeRpc,
    userDataPath: getProfileUserDataPath(),
    appVersion: app.getVersion(),
    whenNetworkReady: state.initialProxyApplicationReady,
    isFenced: isMainProcessCloudFenced,
    onStatus: publishDesktopRelayStatus
  })
  void state.initialProxyApplicationReady.then(async () => {
    if (!isMainProcessCloudFenced()) {
      const { installDesktopRemote } = await import('../../apimes/desktop-remote/desktop-service')
      installDesktopRemote(runtimeRpc, getProfileUserDataPath(), {
        // Off while the setting can't be read.
        allowsDirect: () => {
          const settings = state.store?.getSettings()
          return settings !== undefined && letsSameAccountIn(settings)
        },
        apimesKey: () => (state.store ? currentApimesKey(state.store) : null)
      })
    }
  })
}
