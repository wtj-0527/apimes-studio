import {
  APIMES_STUDIO_SIGN_IN_CHANNELS,
  APIMES_STUDIO_ACCOUNT_SESSION_CHANNELS,
  APIMES_STUDIO_ACCOUNT_DELETION_CHANNELS
} from '#shared/backend/backend-orca-profiles-ipc-channels'
import type { Store } from '../../persistence/loading-store/store'
import type {
  OrcaCloudSignInProgress,
  OrcaProfileListResult
} from '../../../shared/orca-profiles/orca-profiles'
import { getOrcaProfileListState } from '../../apimes-profiles/profile-index-store'
import { isMultiProfileUiEnabled } from '../../orca-profiles/profile-ui-scope'
import type { OrcaAccountService } from '../../orca-profiles/orca-account-service'
import { onOrcaCloudSessionInvalidated } from '../../orca-profiles/cloud-session/profile-cloud-session-invalidation'
import {
  broadcastOrcaProfileAuthStatusChanged,
  broadcastOrcaProfileSignInProgressChanged,
  broadcastTeamPolicyChanges
} from './orca-profile-auth-status-broadcast'
import {
  getOrcaCloudSignInProgress,
  onOrcaCloudSignInProgressChanged
} from '../../orca-profiles/cloud-auth/profile-cloud-sign-in-progress'
import {
  registerLazyIpcGroup,
  type IpcHandleListener,
  type IpcHandleRegistrar
} from '../lazy-ipc-group'
import type { RegisterOrcaProfileHandlersOptions } from './orca-profile-action-handlers'

const APIMES_STUDIO_PROFILE_ACTION_IPC_CHANNELS = [
  'orcaProfiles:createLocal',
  'orcaProfiles:switch',
  'orcaProfiles:transferProject',
  'orcaProfiles:findProjectProfiles',
  ...APIMES_STUDIO_SIGN_IN_CHANNELS,
  'orcaProfiles:createCloudLinked',
  ...APIMES_STUDIO_ACCOUNT_SESSION_CHANNELS
] as const

type ProfileActions = RegisterOrcaProfileHandlersOptions & { store: Store }
type IsTrusted = (event: Parameters<IpcHandleListener>[0]) => boolean

export function registerDesktopOrcaProfileHandlers(
  ipc: IpcHandleRegistrar,
  orcaAccount: OrcaAccountService,
  isTrusted: IsTrusted,
  profiles: ProfileActions
): void {
  ipc.handle('orcaProfiles:list', (): OrcaProfileListResult => ({
    ...getOrcaProfileListState(),
    multiProfileUi: isMultiProfileUiEnabled()
  }))
  registerOrcaProfileHandlers(ipc, orcaAccount, isTrusted, profiles)
}

export function registerOrcaProfileHandlers(
  ipc: IpcHandleRegistrar,
  orcaAccount: OrcaAccountService,
  isTrusted: IsTrusted,
  profiles?: ProfileActions
): () => void {
  ipc.handle('orcaProfiles:authStatus', () => orcaAccount.readAuthStatus())

  ipc.handle('orcaProfiles:signInProgress', (): OrcaCloudSignInProgress | null =>
    getOrcaCloudSignInProgress()
  )

  // Push background invalidation; re-entering onAuthMutation would loop into the relay coordinator that just failed.
  const stopInvalidation = onOrcaCloudSessionInvalidated(broadcastOrcaProfileAuthStatusChanged)
  const stopPolicy = broadcastTeamPolicyChanges()
  const stopProgress = onOrcaCloudSignInProgressChanged(broadcastOrcaProfileSignInProgressChanged)

  const channels = profiles
    ? APIMES_STUDIO_PROFILE_ACTION_IPC_CHANNELS
    : ([...APIMES_STUDIO_SIGN_IN_CHANNELS, ...APIMES_STUDIO_ACCOUNT_SESSION_CHANNELS] as const)
  registerLazyIpcGroup(ipc, channels, async (actions) => {
    const { registerOrcaProfileActionHandlers, registerOrcaAccountActions } =
      await import('./orca-profile-action-handlers')
    if (profiles) {
      registerOrcaProfileActionHandlers(profiles.store, orcaAccount, profiles, actions)
    }
    registerOrcaAccountActions(orcaAccount, actions)
  })

  registerLazyIpcGroup(ipc, APIMES_STUDIO_ACCOUNT_DELETION_CHANNELS, async (actions) => {
    const { registerOrcaProfileAccountDeletionHandlers } =
      await import('./orca-profile-account-deletion-handlers')
    registerOrcaProfileAccountDeletionHandlers(orcaAccount, actions, isTrusted)
  })
  return () => {
    stopInvalidation()
    stopPolicy()
    stopProgress()
  }
}
