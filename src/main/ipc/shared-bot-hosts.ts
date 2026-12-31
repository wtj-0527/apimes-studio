// Window-only: this desktop's view of the agents shared with its Orca account. Their hosts are reached
// as paired servers through runtimeEnvironments (shared-host-keys.ts); this computer's own phones only
// ask for keys of their own (rpc/methods/bots/sharing/share-phone.ts).
import { BrowserWindow, ipcMain } from 'electron'
import { z } from 'zod'
import { BotShareIdSchema } from '#shared/bots/sharing/bot-team-shares'
import type { SharedBotHostsState } from '#shared/bots/shared-with-me/shared-bot-hosts'
import type { ConnectorCloud } from '../connector-cloud/connector-cloud'
import { retireStateOfEndedSharedHosts } from '../runtime/environments/saved-runtime-environments'
import { translateMain } from '../i18n/main-i18n'
import { setSharedBotAnswerTranslator } from '../bots/shared-with-me/shared-bot-host-answers'
import type { SharedBotHosts } from '../bots/shared-with-me/shared-bot-hosts'
import { setSharedBotHostSidebarOrder } from '../bots/shared-with-me/shared-bot-mine-apply'
import type { OwnAgents } from '../bots/shared-with-me/switched-shared-bot-hosts'
import {
  createSharedBotHosts,
  followSharedBotHosts
} from '../bots/shared-with-me/shared-bot-hosts-install'
import { setSharedHostsOwner } from '../bots/shared-with-me/runtime-environment-shared-hosts'
import {
  removeOldSharedBotHomes,
  type SharedBotHomeCleanupDeps
} from '../bots/shared-with-me/shared-bot-home-cleanup'
import { lazyZodSchema } from '#shared/schema/lazy-zod-schema'
import { teamSharingOn } from '../bots/team-share/team-sharing-switch'
import type { BotInviteCloudCall } from '../bots/team-share/bot-invite-email'
import {
  confirmAccountEmailCode,
  proveAccountEmailByInvite,
  sendAccountEmailCode
} from '../bots/shared-with-me/account-email-verification'
import { getActiveCloudCapabilities } from '../orca-profiles/cloud-auth/active-team-capabilities'
import {
  ACCOUNT_EMAIL_CODE,
  ACCOUNT_INVITE_TOKEN,
  type AccountEmailConfirmResult,
  type AccountInviteProofResult
} from '#shared/apimes/account-email'

const ShareArgs = lazyZodSchema(() => z.object({ shareId: BotShareIdSchema }))
const SendAgainArgs = lazyZodSchema(() =>
  z.object({
    environmentId: z.string().min(1),
    clientMessageId: z.string().min(1)
  })
)
const EmailCodeArgs = lazyZodSchema(() => z.object({ code: z.string().regex(ACCOUNT_EMAIL_CODE) }))
const InviteTokenArgs = lazyZodSchema(() =>
  z.object({ token: z.string().regex(ACCOUNT_INVITE_TOKEN) })
)
const HostArgs = lazyZodSchema(() => z.object({ environmentId: z.string().min(1) }))
const SidebarOrderArgs = lazyZodSchema(() =>
  z.object({
    environmentId: z.string().min(1),
    sidebarOrder: z.number().int().nonnegative()
  })
)

export function registerSharedBotHostsHandlers(args: {
  userDataPath: string
  cloud: () => ConnectorCloud | null
  isFenced: () => boolean
  homes: Pick<SharedBotHomeCleanupDeps, 'folderWorkspaceIds' | 'deleteFolderWorkspace'>
  /** The list this computer's phones read (sharedBots.phone.list) changed. */
  phoneSharesChanged: () => void
  ownAgents: () => OwnAgents
  onOwnKeyReady: (listener: () => void) => void
  /** Calls the sign-in service as the signed-in account; null signed out. */
  accountCall: () => BotInviteCloudCall | null
  refreshAccount: () => Promise<unknown>
}): SharedBotHosts {
  const send = (state: SharedBotHostsState): void => {
    hosts.phones.noteListed(args.phoneSharesChanged)
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.webContents.isDestroyed()) {
        window.webContents.send('sharedBotHosts:changed', state)
      }
    }
  }
  setSharedBotAnswerTranslator(translateMain)
  const hosts = createSharedBotHosts({
    userDataPath: args.userDataPath,
    cloud: args.cloud,
    account: () => args.cloud()?.signedInAccount() ?? null,
    ownAgents: args.ownAgents,
    publish: send,
    retireEnded: retireStateOfEndedSharedHosts
  })
  const channels = [
    'sharedBotHosts:list',
    'sharedBotHosts:sendAgain',
    'sharedBotHosts:accept',
    'sharedBotHosts:decline',
    'sharedBotHosts:retryNow',
    'sharedBotHosts:setSidebarOrder',
    'sharedBotHosts:sendEmailCode',
    'sharedBotHosts:confirmEmailCode',
    'sharedBotHosts:proveByInvite'
  ]
  for (const channel of channels) {
    ipcMain.removeHandler(channel)
  }
  // Answered once the kept shares are loaded, so the window never reads an empty list as "none".
  ipcMain.handle('sharedBotHosts:list', async () => {
    await hosts.ready()
    return hosts.state()
  })
  // Off, the window's asks change nothing: false, as for a share that isn't offered now.
  ipcMain.handle('sharedBotHosts:sendAgain', (_event, raw: unknown) => {
    const { environmentId, clientMessageId } = SendAgainArgs.parse(raw)
    return teamSharingOn() && hosts.sendAgain(environmentId, clientMessageId)
  })
  ipcMain.handle(
    'sharedBotHosts:accept',
    (_event, raw: unknown) => teamSharingOn() && hosts.accept(ShareArgs.parse(raw).shareId)
  )
  ipcMain.handle(
    'sharedBotHosts:decline',
    (_event, raw: unknown) => teamSharingOn() && hosts.decline(ShareArgs.parse(raw).shareId)
  )
  ipcMain.handle('sharedBotHosts:sendEmailCode', () =>
    teamSharingOn() ? sendAccountEmailCode(args.accountCall()) : { status: 'failed' }
  )
  ipcMain.handle(
    'sharedBotHosts:confirmEmailCode',
    async (_event, raw: unknown): Promise<AccountEmailConfirmResult> => {
      const { code } = EmailCodeArgs.parse(raw)
      const result = await confirmAccountEmailCode(args.accountCall(), code)
      if (result.status === 'verified') {
        // The saved capabilities still say unverified until they are read again.
        await args.refreshAccount().catch(() => {})
        void hosts.emailVerified()
      }
      return result
    }
  )
  ipcMain.handle(
    'sharedBotHosts:proveByInvite',
    async (_event, raw: unknown): Promise<AccountInviteProofResult> => {
      const result = await proveAccountEmailByInvite({
        call: args.accountCall(),
        token: InviteTokenArgs.parse(raw).token,
        refreshAccount: args.refreshAccount,
        emailVerified: () => getActiveCloudCapabilities()?.emailVerified
      })
      if (result.status !== 'verified') {
        return result
      }
      if (!teamSharingOn()) {
        return { status: 'disabled' }
      }
      // Waited for, so the window has the invites by the time this answers.
      await hosts.emailVerified()
      return result
    }
  )
  ipcMain.handle('sharedBotHosts:retryNow', (_event, raw: unknown) => {
    const { environmentId } = HostArgs.parse(raw)
    return teamSharingOn() ? hosts.retryNow(environmentId) : null
  })
  ipcMain.handle('sharedBotHosts:setSidebarOrder', async (_event, raw: unknown) => {
    const { environmentId, sidebarOrder } = SidebarOrderArgs.parse(raw)
    if (!teamSharingOn()) {
      return false
    }
    await hosts.ready()
    const outcome = setSharedBotHostSidebarOrder(hosts.store, environmentId, sidebarOrder)
    if (outcome === 'changed') {
      send(hosts.state())
    }
    return outcome !== null
  })
  setSharedHostsOwner(hosts)
  // Started after it, so no refresh rewrites a share while its old home is removed.
  followSharedBotHosts(hosts, {
    cloud: args.cloud,
    isFenced: args.isFenced,
    onOwnKeyReady: args.onOwnKeyReady,
    before: () =>
      hosts
        .ready()
        .then(() =>
          removeOldSharedBotHomes({
            ...args.homes,
            userDataPath: args.userDataPath,
            store: hosts.store
          })
        )
        .catch((error: unknown) => console.warn('[shared-agents] old home cleanup failed', error)),
    changed: () => void hosts.ready().then(() => send(hosts.state()))
  })
  return hosts
}
