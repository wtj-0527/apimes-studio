import {
  APIMES_STUDIO_PROFILE_AUTH_STATUS_CHANGED_CHANNEL,
  APIMES_STUDIO_PROFILE_SIGN_IN_PROGRESS_CHANGED_CHANNEL
} from '../orca-profiles/orca-profile-channels'

export const APIMES_STUDIO_SIGN_IN_CHANNELS = [
  'orcaProfiles:connectCurrent',
  'orcaProfiles:cancelSignIn'
] as const

export const APIMES_STUDIO_ACCOUNT_SESSION_CHANNELS = [
  'orcaProfiles:refreshAuth',
  'orcaProfiles:signOutCurrent',
  'orcaProfiles:selectOrg',
  'orcaProfiles:openCloudConsole'
] as const

export const APIMES_STUDIO_ACCOUNT_DELETION_CHANNELS = [
  'orcaProfiles:accountDeletionPreview',
  'orcaProfiles:accountDeletionStart'
] as const

export const BACKEND_ORCA_PROFILES_IPC_INVOKE_CHANNELS = [
  'orcaProfiles:authStatus',
  'orcaProfiles:signInProgress',
  ...APIMES_STUDIO_SIGN_IN_CHANNELS,
  ...APIMES_STUDIO_ACCOUNT_SESSION_CHANNELS,
  ...APIMES_STUDIO_ACCOUNT_DELETION_CHANNELS
] as const

export const BACKEND_ORCA_PROFILES_HOST_SEND_CHANNELS = [
  APIMES_STUDIO_PROFILE_AUTH_STATUS_CHANGED_CHANNEL,
  APIMES_STUDIO_PROFILE_SIGN_IN_PROGRESS_CHANGED_CHANNEL
] as const
