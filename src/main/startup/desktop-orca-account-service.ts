import { powerMonitor } from 'electron'
import { watchPeerPlan } from '../runtime/rpc/mobile/peer-plan'
import { OrcaAccountService } from '../orca-profiles/orca-account-service'
import { botAccountSwitchBlocker } from '../bots/chats/bot-account-switch-blocker'
import { mainProcessConnectorCloud, refreshSharedBotHosts } from './cloud-startup/cloud-lifecycle'
import { mainProcessState as state } from './main-process-state'
import { redeclarePairedDesktopAccounts } from '../runtime/environments/connections/runtime-environment-request-connections'
import { broadcastOrcaProfileAuthStatusChanged } from '../ipc/profiles/orca-profile-auth-status-broadcast'
import { scheduleTeamPolicyRefresh } from '../orca-profiles/cloud-auth/team-policy-refresh'
import { setConnectorAccountRefresh } from '../connector-cloud/connector-account-refresh'
import { demandBotSubsystemsIfSignedIn } from '../core-desktop/bot-subsystems-demand'

export function createDesktopOrcaAccountService(
  openBrowser: (url: string) => Promise<void>
): OrcaAccountService {
  const account = new OrcaAccountService({
    openBrowser,
    accountBoundLinks: botAccountSwitchBlocker({
      bots: () => state.core.runtime?.bots ?? null,
      profileId: () => state.activeOrcaProfile?.profile.id ?? null
    }),
    hooks: {
      onAuthMutation: () => {
        // An auth change retries relay installation after launch-time failure.
        state.core.relayHost?.accountChanged()
        mainProcessConnectorCloud()?.accountChanged()
        // bots.list's connectorAccess follows the account's capabilities, with or without a connection.
        state.core.runtime?.notifyBotsChanged({ kinds: ['settings'] })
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
        state.core.runtime?.notifyBotsChanged({ kinds: ['settings'] })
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
  state.core.stopTeamPolicyRefresh = () => {
    stopTeam()
    peers.stop()
    powerMonitor.off('resume', peers.resume)
  }
  return account
}
