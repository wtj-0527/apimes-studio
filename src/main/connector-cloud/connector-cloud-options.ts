import type { ConnectorMachine } from './connector-machine'
import type { ConnectorTokenMint } from './connector-transport'
import type { ConnectorReplyJournal } from './connector-reply-outbox'
import type { ConnectorReplyBody } from './connector-replies'
import type { ConnectorResult } from './connector-cloud-request'
import type { ConnectorReplyResponse } from '../../shared/connectors/connector-cloud-contract'
import type { ConnectorWakeSocketFactory } from './connector-wake-socket'
import type { InviteWakeSignIn } from './connector-invite-wake'
import type { OrcaCloudCapabilities } from '../../shared/orca-profiles/orca-cloud-capabilities'

/** APIMes: what decides whether the account may use the connector (a Studio subscription). */
export type ConnectorEntitlement = {
  /** False on builds whose connector needs no plan. */
  gated: boolean
  /** A development connector address is set. */
  override: boolean
  /** The signed-in account's capabilities as last refreshed; null while none are known. */
  capabilities: () => OrcaCloudCapabilities | null
  /** A mint started the account's free trial: its capabilities are stale. */
  trialClaimed?: () => void
}

/** What a host's link to the Orca Cloud connector is built from. */
export type ConnectorCloudOptions = {
  userDataPath: string
  origin: string
  machine: ConnectorMachine
  /** The signed-in Orca account, or null while signed out. */
  account: () => string | null
  /** Quitting or relaunching into another profile: nothing new starts, as for the relay. */
  isFenced: () => boolean
  /** Mints connector tokens for one account and no other; `claimTrial` says whether a mint now starts
   *  the account's free trial. */
  mintFor: (account: string, claimTrial?: () => boolean) => ConnectorTokenMint
  /** Absent: the account may always connect. */
  entitlement?: ConnectorEntitlement
  /** `status()` may have changed. */
  onStatusChanged?: () => void
  /** The signed-in account is another one, or none: setups in flight belong to the old one. */
  onAccountSwitched?: () => void
  fetchImpl?: typeof globalThis.fetch
  /** The journal's reply outbox (design item 125); null while no journal is open. */
  replyJournal?: () => ConnectorReplyJournal | null
  /** A Slack reply or turn-end settled (accepted after journal.sent, or dropped). */
  onRepliesSettled?: (externalId?: string) => void
  /** The cloud asked this host to re-send open Slack item-ask cards. */
  onRefillItemAsks?: () => void
  /** The sign-in's own way to the share list and the invite wake; without it shares are read as a
   *  connector. */
  signIn?: InviteWakeSignIn
  /** Opens wake sockets; tests pass a fake. */
  wakeSocketFactory?: ConnectorWakeSocketFactory
  /** Whether an agent's link to an item names one on this computer, read for the profile in use;
   *  null when its numbers can't be read (connector-item-links.ts). */
  botItemNumbers?: () => Promise<((number: number) => boolean) | null>
  /** APIMes: a GitHub conversation's answer, which its connector takes as an issue comment rather
   *  than through /replies (bot-github-answer.ts); null for any other conversation. */
  githubAnswer?: (
    body: ConnectorReplyBody
  ) => Promise<ConnectorResult<ConnectorReplyResponse>> | null
}
