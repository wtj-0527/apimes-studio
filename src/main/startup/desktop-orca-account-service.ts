import { powerMonitor } from 'electron'
import { watchPeerPlan } from '../runtime/rpc/mobile/peer-plan'
import { OrcaAccountService } from '../orca-profiles/orca-account-service'
import { botAccountSwitchBlocker } from '../bots/chats/bot-account-switch-blocker'
import { mainProcessConnectorCloud, refreshSharedBotHosts } from './cloud-startup/cloud-lifecycle'
import { mainProcessState as state } from './main-process-state'
import { redeclarePairedDesktopAccounts } from '../runtime/environments/connections/runtime-environment-request-connections'
import { broadcastOrcaProfileAuthStatusChanged } from '../ipc/profiles/orca-profile-auth-status-broadcast'
import { scheduleTeamPolicyRefresh } from '../orca-profiles/cloud-auth/team-policy-refresh'
import {
  currentApimesKey,
  ENDED_SESSION_RETRY_MS,
  linkApimesCloudAccount
} from '../apimes/apimes/apimes-cloud-account'
import {
  onUnsentSignOutChanged,
  settleOwedSignOuts
} from '../orca-profiles/cloud-auth/owed-sign-outs'
import { knownApimesDeviceLabel } from '../apimes/apimes/apimes-device-label'
import { onOrcaCloudSessionInvalidated } from '../orca-profiles/cloud-session/profile-cloud-session-invalidation'
import { getProfileUserDataPath } from '../orca-profiles/profile-storage-paths'
import { setConnectorAccountRefresh } from '../connector-cloud/connector-account-refresh'
import { demandBotSubsystemsIfSignedIn } from '../core-desktop/bot-subsystems-demand'

export function createDesktopOrcaAccountService(
  openBrowser: (url: string) => Promise<void>
): OrcaAccountService {
  const account = new OrcaAccountService({
    openBrowser,
    accountBoundLinks: botAccountSwitchBlocker({
      bots: () => state.core.runtime?.parts.bots.records ?? null,
      profileId: () => state.activeOrcaProfile?.profile.id ?? null
    }),
    deviceKey: {
      take: async () => {
        const { takeApimesDeviceKey } = await import('../apimes/apimes/apimes-service')
        return state.store && takeApimesDeviceKey(state.store)
      },
      forget: async (key) => {
        const { forgetApimesDeviceKey } = await import('../apimes/apimes/apimes-service')
        if (state.store) {
          forgetApimesDeviceKey(state.store, key)
        }
      }
    },
    hooks: {
      onDeviceKeyForgotten: broadcastOrcaProfileAuthStatusChanged,
      onAuthMutation: () => {
        // An auth change retries relay installation after launch-time failure.
        state.core.relayHost?.accountChanged()
        mainProcessConnectorCloud()?.accountChanged()
        // bots.list's connectorAccess follows the account's capabilities, with or without a connection.
        state.core.runtime?.parts.bots.notifyBotsChanged({ kinds: ['settings'] })
        demandBotSubsystemsIfSignedIn()
        refreshSharedBotHosts()
        redeclarePairedDesktopAccounts()
        broadcastOrcaProfileAuthStatusChanged()
      },
      onSignedIn: () => mainProcessConnectorCloud()?.signedIn(),
      // Only sign-out fences paired phones; reasonless quit/relaunch must not look like logout.
      onBeforeSignOut: () => {
        state.core.relayHost?.signOutStarted()
        mainProcessConnectorCloud()?.signOutStarted()
        // Sharing hides now, not once the logout request returns.
        refreshSharedBotHosts()
      },
      onAfterSignOut: () => {
        mainProcessConnectorCloud()?.signOutFinished()
        state.core.runtime?.parts.bots.notifyBotsChanged({ kinds: ['settings'] })
        refreshSharedBotHosts()
        redeclarePairedDesktopAccounts()
        // A runtime RPC sign-out has no renderer caller to take the new status.
        broadcastOrcaProfileAuthStatusChanged()
      }
    }
  })
  setConnectorAccountRefresh(() => account.refreshAuth())
  state.core.stopTeamPolicyRefresh?.()
  const stopTeam = scheduleTeamPolicyRefresh(account)
  const peers = watchPeerPlan(account)
  powerMonitor.on('resume', peers.resume)
  const settle = (): void => void settleOwedSignOuts(getProfileUserDataPath())
  const stopUnsent = onUnsentSignOutChanged(broadcastOrcaProfileAuthStatusChanged)
  settle()
  // Read ahead, so that renewing the sign-in can name this computer.
  knownApimesDeviceLabel()
  powerMonitor.on('resume', settle)
  // The device key either opens a new session or turns out to be signed out as well.
  const stopEnded = onOrcaCloudSessionInvalidated(() => {
    if (state.store) {
      void linkApimesCloudAccount(account, currentApimesKey(state.store), {
        retryMs: ENDED_SESSION_RETRY_MS
      })
    }
  })
  state.core.stopTeamPolicyRefresh = () => {
    stopTeam()
    stopEnded()
    stopUnsent()
    peers.stop()
    powerMonitor.off('resume', peers.resume)
    powerMonitor.off('resume', settle)
  }
  return account
}
