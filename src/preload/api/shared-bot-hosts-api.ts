import type {
  AccountEmailCodeResult,
  AccountEmailConfirmResult,
  AccountInviteProofResult
} from '#shared/apimes/account-email'
import type {
  SharedBotHostsState,
  SharedBotRetryAnswer
} from '../../shared/bots/shared-with-me/shared-bot-hosts'

/** The agents shared with this Orca account, and held messages sent again. */
export type SharedBotHostsApi = {
  list: () => Promise<SharedBotHostsState>
  onChanged: (callback: (state: SharedBotHostsState) => void) => () => void
  /** Holds a message the host refused again, under a new id; false when nothing was held. */
  sendAgain: (args: { environmentId: string; clientMessageId: string }) => Promise<boolean>
  /** Accepts a share offered to this account, which then pairs; false when it isn't offered now. */
  accept: (args: { shareId: string }) => Promise<boolean>
  /** Declines it for good; false when it isn't offered now. */
  decline: (args: { shareId: string }) => Promise<boolean>
  /** Mails the account's own address a code, which proves it so invites to it are listed. */
  sendEmailCode?: () => Promise<AccountEmailCodeResult>
  confirmEmailCode?: (args: { code: string }) => Promise<AccountEmailConfirmResult>
  /** Proves the account's email with an invite email's link, then reads its invites. */
  proveByInvite?: (args: { token: string }) => Promise<AccountInviteProofResult>
  /** The user asked for an agent whose computer isn't linked: tried now, one try at a time. Null: sharing is off. */
  retryNow?: (args: { environmentId: string }) => Promise<SharedBotRetryAnswer | null>
  /** Saves this viewer's sidebar order for a shared agent locally. */
  setSidebarOrder?: (args: { environmentId: string; sidebarOrder: number }) => Promise<boolean>
}
