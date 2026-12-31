import { agentCliPolicy } from '../../shared/updater/agent-cli-update-mode'
import type {
  AccountDeletionPreviewResult,
  DesktopAccountDeletionStartResult
} from '../../shared/orca-profiles/account-deletion'
import type {
  ConnectCurrentOrcaProfileResult,
  CreateCloudLinkedOrcaProfileArgs,
  CreateCloudLinkedOrcaProfileResult,
  OrcaProfileAuthStatus,
  RefreshCurrentOrcaProfileAuthResult,
  SelectOrcaProfileOrgResult,
  SignOutCurrentOrcaProfileArgs,
  SignOutCurrentOrcaProfileResult
} from '../../shared/orca-profiles/orca-profiles'
import { loadCloudSessionOnMiss } from './cloud-session/profile-cloud-session-owner'
import { getProfileUserDataPath } from './profile-storage-paths'
import {
  connectCurrentOrcaProfile,
  createCloudLinkedOrcaProfile,
  getCurrentOrcaProfileAuthStatus,
  selectCurrentOrcaProfileOrg,
  signOutCurrentOrcaProfile
} from './cloud-auth/profile-cloud-service'
import {
  previewCurrentOrcaAccountDeletion,
  startCurrentOrcaAccountDeletion
} from './cloud-auth/account-deletion-service'
import { refreshCurrentOrcaProfileAuth } from './cloud-auth/profile-cloud-capability-refresh'
import { openOrcaCloudConsole, type OpenAccountBrowser } from './cloud-console/cloud-console-link'
import type {
  OrcaCloudConsoleOpenResult,
  OrcaCloudConsoleSection
} from '../../shared/orca-cloud-console'
import type { OrcaCloudAuthConfig } from './cloud-auth/profile-cloud-auth-config'
import { signInCurrentOrcaProfileWithCode } from './cloud-auth/profile-cloud-code-sign-in'
import {
  DEVICE_SIGNED_OUT,
  signInCurrentOrcaProfileWithApimesKey
} from '../apimes/apimes/apimes-cloud-sign-in'
import { isSignedOutKey, signedInAgain, type OwedDeviceKey } from './cloud-auth/owed-sign-outs'
import type { OrcaCloudAuthorizationCode } from './cloud-auth/profile-cloud-pkce'
import type {
  CloudAccountTransition,
  CloudSessionCommitGuards
} from './cloud-session/profile-cloud-session-commit'

/** Side effects every account change must run, whichever caller (window or runtime RPC) made it. */
export type OrcaAccountLifecycleHooks = {
  /** After a sign-in, org change or capability refresh succeeds. */
  onAuthMutation?: () => void
  /** After `onAuthMutation`, for a completed sign-in only (never a refresh), even as the same account. */
  onSignedIn?: () => void
  /** Before sign-out touches the network, so nothing keeps running as the old account. */
  onBeforeSignOut?: () => void
  onAfterSignOut?: () => void
  onDeviceKeyForgotten?: () => void
}

export type OrcaAccountServicePorts = {
  /** Hosts without a browser (orcad) never start the loopback flow, so they pass a refusing opener. */
  openBrowser: OpenAccountBrowser
  userDataPath?: () => string
  hooks?: OrcaAccountLifecycleHooks
  /** Links other features made under an account; while they exist, only that account may be
   * signed in. */
  accountBoundLinks?: AccountBoundLinks
  /** The key this computer's agents use with the account; it goes with the sign-in. */
  deviceKey?: AccountDeviceKey
}

export type AccountDeviceKey = {
  /** Forgets the key here and answers how to end it on the server; null without one. */
  take: () => Promise<OwedDeviceKey | null>
  /** Forgets a key the service says was signed out, unless another took its place. */
  forget: (key: string) => Promise<void>
}

export type AccountBoundLinks = {
  /** The profile whose links these are; an account change for any other profile is refused. */
  profileId: () => string | null
  /** Why `nextUserId` may not become the account, or null. A link with no recorded owner belongs
   * to `profileUserId`, the profile's current account. */
  refusal: (nextUserId: string, profileUserId: string | null) => string | null
  /** The accounts the links belong to and the bots that hold them, for a page that warns before a move. */
  holders?: (profileUserId: string | null) => { ownerUserIds: string[]; botNames: string[] }
}

/** One Orca account per host; Electron-free so desktop and orcad share it. */
export class OrcaAccountService {
  private readonly openBrowser: OpenAccountBrowser
  private readonly userDataPath: () => string
  private readonly hooks: OrcaAccountLifecycleHooks
  private readonly accountBoundLinks: AccountBoundLinks | undefined
  private readonly deviceKey: AccountDeviceKey | undefined
  private readonly signOutListeners = new Set<() => void>()

  constructor(ports: OrcaAccountServicePorts) {
    this.openBrowser = ports.openBrowser
    this.userDataPath = ports.userDataPath ?? getProfileUserDataPath
    this.hooks = ports.hooks ?? {}
    this.accountBoundLinks = ports.accountBoundLinks
    this.deviceKey = ports.deviceKey
  }

  /** Checked against the exchanged identity right before an account is committed. */
  private readonly mayCommit = (transition: CloudAccountTransition): string | null => {
    const links = this.accountBoundLinks
    if (!links) {
      return null
    }
    if (links.profileId() !== transition.profileId) {
      return 'The Orca profile changed during sign-in. Try again.'
    }
    return links.refusal(transition.nextUserId, transition.currentUserId)
  }

  readAuthStatus(): OrcaProfileAuthStatus | Promise<OrcaProfileAuthStatus> {
    const auth = this.getAuthStatus()
    const load =
      auth.cloud && auth.persistence === 'none'
        ? loadCloudSessionOnMiss(auth.activeProfileId, this.userDataPath())
        : undefined
    return load ? load.then(() => this.getAuthStatus()) : auth
  }

  getAuthStatus(): OrcaProfileAuthStatus {
    return getCurrentOrcaProfileAuthStatus(this.userDataPath())
  }

  /** What a sign-in's approval page shows before it moves this host to another account: the
   *  account it was on, and who its bots' links belong to. */
  signInContext(): {
    previous: { userId: string; email: string } | null
    links: { ownerUserIds: string[]; botNames: string[] } | null
  } {
    const cloud = this.getAuthStatus().cloud
    const previous = cloud ? { userId: cloud.userId, email: cloud.email } : null
    const links = this.accountBoundLinks?.holders?.(previous?.userId ?? null) ?? null
    return { previous, links: links && links.ownerUserIds.length > 0 ? links : null }
  }

  async connect(): Promise<ConnectCurrentOrcaProfileResult> {
    const result = await connectCurrentOrcaProfile(
      this.userDataPath(),
      this.openBrowser,
      this.mayCommit
    )
    if (result.status === 'connected') {
      await signedInAgain(this.userDataPath())
      this.hooks.onAuthMutation?.()
      this.hooks.onSignedIn?.()
    } else if (result.status === 'failed') {
      console.warn('[orca-account] Sign-in failed:', result.error)
    }
    return result
  }

  /** Finishes a sign-in whose browser leg ran on another device. */
  async signInWithCode(
    config: OrcaCloudAuthConfig,
    code: OrcaCloudAuthorizationCode,
    guards: Pick<
      CloudSessionCommitGuards,
      'signal' | 'requireSealedStorage' | 'expectedLinkEpoch'
    > = {}
  ): Promise<ConnectCurrentOrcaProfileResult> {
    const result = await signInCurrentOrcaProfileWithCode(this.userDataPath(), config, code, {
      ...guards,
      mayCommit: this.mayCommit
    })
    if (result.status === 'connected') {
      await signedInAgain(this.userDataPath())
      this.hooks.onAuthMutation?.()
      this.hooks.onSignedIn?.()
    }
    return result
  }

  /** APIMes fork layer: signs in with the session this device's APIMes key opens (one APIMes sign-in).
   *  A key that was signed out here stays so until the person gives it again (`signedInAgain`). */
  async signInWithApimesKey(
    config: OrcaCloudAuthConfig,
    apimesKey: string
  ): Promise<ConnectCurrentOrcaProfileResult> {
    if (await isSignedOutKey(this.userDataPath(), apimesKey)) {
      await this.deviceSignedOut(apimesKey)
      return { status: 'failed', auth: this.getAuthStatus(), error: DEVICE_SIGNED_OUT }
    }
    const result = await signInCurrentOrcaProfileWithApimesKey(
      this.userDataPath(),
      config,
      apimesKey,
      { mayCommit: this.mayCommit }
    )
    if (result.status === 'failed' && result.error === DEVICE_SIGNED_OUT) {
      await this.deviceSignedOut(apimesKey)
    }
    if (result.status === 'connected') {
      this.hooks.onAuthMutation?.()
      this.hooks.onSignedIn?.()
    }
    return result
  }

  /** `onCreated` runs before the account hooks, for per-profile setup the caller owns. */
  async createCloudLinked(
    args: CreateCloudLinkedOrcaProfileArgs,
    initialize?: (profileId: string) => void | Promise<void>
  ): Promise<CreateCloudLinkedOrcaProfileResult> {
    const result = await createCloudLinkedOrcaProfile(this.userDataPath(), args, initialize)
    if (result.status === 'created') {
      this.hooks.onAuthMutation?.()
    }
    return result
  }

  openConsole(section: OrcaCloudConsoleSection): Promise<OrcaCloudConsoleOpenResult> {
    return openOrcaCloudConsole(this.userDataPath(), section, this.openBrowser)
  }

  accountDeletionPreview(): Promise<AccountDeletionPreviewResult> {
    return previewCurrentOrcaAccountDeletion(this.userDataPath())
  }

  accountDeletionStart(
    email: string,
    expectedUserId: string
  ): Promise<DesktopAccountDeletionStartResult> {
    return startCurrentOrcaAccountDeletion(this.userDataPath(), email, expectedUserId)
  }

  async refreshAuth(options?: {
    notifyUnchanged?: boolean
  }): Promise<RefreshCurrentOrcaProfileAuthResult> {
    const status = options?.notifyUnchanged === false ? this.readAuthStatus() : undefined
    const previous = status instanceof Promise ? await status : status
    const result = await refreshCurrentOrcaProfileAuth(this.userDataPath())
    const statusChanged =
      result.status === 'refreshed' ||
      (result.status === 'reconnect-required' && previous?.state !== result.auth.state) ||
      (result.status === 'failed' &&
        previous !== undefined &&
        previous.managedGate?.blocked !== result.auth.managedGate?.blocked)
    if (statusChanged && (!previous || authPolicyChanged(previous, result.auth))) {
      this.hooks.onAuthMutation?.()
    }
    return result
  }

  async selectOrg(orgId: string): Promise<SelectOrcaProfileOrgResult> {
    const result = await selectCurrentOrcaProfileOrg(this.userDataPath(), orgId)
    if (result.status === 'selected') {
      this.hooks.onAuthMutation?.()
    }
    return result
  }

  /** Every sign-out, whichever caller (window or runtime RPC) made it. */
  onSignOutStarted(listener: () => void): () => void {
    this.signOutListeners.add(listener)
    return () => {
      this.signOutListeners.delete(listener)
    }
  }

  /** The service said `key` was signed out, from the website for example. The cloud sign-in ends
   *  only if the service says so of it too. */
  async deviceSignedOut(key: string): Promise<void> {
    await this.deviceKey?.forget(key)
    this.hooks.onDeviceKeyForgotten?.()
  }

  async signOut(args?: SignOutCurrentOrcaProfileArgs): Promise<SignOutCurrentOrcaProfileResult> {
    // Checked before anything stops or a pending sign-in is dropped: both may be the new account's.
    if (args) {
      const auth = this.getAuthStatus()
      if (auth.cloud?.userId !== args.expectedUserId) {
        return { status: 'account-changed', auth }
      }
    }
    for (const listener of this.signOutListeners) {
      listener()
    }
    this.hooks.onBeforeSignOut?.()
    try {
      // First, or the sign-in would come back with it.
      const deviceKey = await this.deviceKey?.take()
      return await signOutCurrentOrcaProfile(this.userDataPath(), deviceKey)
    } finally {
      this.hooks.onAfterSignOut?.()
    }
  }
}

function authPolicyChanged(previous: OrcaProfileAuthStatus, next: OrcaProfileAuthStatus): boolean {
  return (
    agentCliPolicy(previous) !== agentCliPolicy(next) ||
    previous.cloud?.activeOrgId !== next.cloud?.activeOrgId ||
    previous.state !== next.state ||
    previous.managedGate?.blocked !== next.managedGate?.blocked ||
    previous.managedGate?.reason !== next.managedGate?.reason ||
    JSON.stringify(previous.capabilities?.flags) !== JSON.stringify(next.capabilities?.flags) ||
    JSON.stringify(previous.capabilities?.teamPolicy) !==
      JSON.stringify(next.capabilities?.teamPolicy) ||
    JSON.stringify(previous.capabilities?.studioPlan) !==
      JSON.stringify(next.capabilities?.studioPlan)
  )
}
