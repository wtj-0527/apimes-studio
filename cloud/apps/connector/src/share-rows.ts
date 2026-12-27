import type { ConnectorHelloRequest } from '@apimes-cloud/connector-contract'

/** email: verified by this very sign-in, normalized; null, it reaches no share. */
export type Guest = { account: string; email: string | null; name?: string | undefined }
export type Row = {
  id: string
  account: string
  machine: string
  bot: string
  email: string | null
  guest: string | null
  declined: number
  accepted: number
  guest_name: string | null
  card: string | null
}
/** What its host's hello said of a share. invited: it still lists the email, not who took it. */
export type Card = Pick<ConnectorHelloRequest, 'hostKey'> &
  Pick<NonNullable<ConnectorHelloRequest['bots']>[number], 'botPurpose' | 'agentCard'> & {
    botName: string
    ownerName: string
    invited?: boolean
  }
export const cardOf = (row: Row): Card | null => (row.card ? JSON.parse(row.card) : null)
// Each owner's oldest before any owner's next, so no one's invites crowd out another's.
export const FAIR = 'row_number() OVER (PARTITION BY s.account ORDER BY s.rowid)'
// A device asked for that its host has yet to answer.
export const ASKING = `EXISTS (SELECT 1 FROM deliveries d WHERE d.lane=share_keys.share AND d.state!='done' AND d.expires>?
 AND json_extract(d.body,'$.kind')='share_accept' AND json_extract(d.body,'$.devicePublicKey')=share_keys.device_key)`
// The account alone isn't enough: someone else may have signed it up with this email first.
export const isTheirs = (row: Row, guest: Guest) =>
  row.guest === guest.account && row.email !== null && row.email === guest.email
