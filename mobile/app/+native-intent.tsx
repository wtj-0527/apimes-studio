// usePairingLinks owns a connect trip's "Open Orca" return and every bot or share link; app/ has no
// route for them, so Expo Router would land on Unmatched Route after usePairingLinks already went Home.
import { parseBotLinkTarget } from '../src/bots/links/bot-link-target'
import { isConnectorReturnLink } from '../src/bots/connectors/connector-return-link'
import { isShareArrivalLink } from '../src/incoming-share/share-arrival-link'

export function redirectSystemPath({ path }: { path: string | null }): string | null {
  return path !== null &&
    (isConnectorReturnLink(path) || isShareArrivalLink(path) || parseBotLinkTarget(path) !== null)
    ? null
    : path
}
