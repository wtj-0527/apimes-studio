import { useChatMemberReason } from '@/lib/bots/use-bot-member-limit'
import { BotMemberLimited } from '../bots/BotMemberLimited'
import { ComposioSetupChatCard } from '../bots/composio/ComposioSetupChatCard'
import { GoogleSetupChatCard } from '../bots/google/setup-cards/GoogleSetupChatCard'
import type {
  NativeChatBlockBotCardKind,
  NativeChatBotCardValues,
  NativeChatMessageBotCard
} from '../../../../shared/native-chat/bot-cards/native-chat-bot-card-kind'
import { NativeChatBotCreateOfferCard } from './NativeChatBotCreateOfferCard'
import { NativeChatBotRequestCard } from './NativeChatBotRequestCard'
import { NativeChatConnectorOfferCard } from './NativeChatConnectorOfferCard'
import { NativeChatImportDoneCard } from './NativeChatImportDoneCard'
import { NativeChatImportPlanCard } from './NativeChatImportPlanCard'
import { NativeChatMemoryUpdatedRow } from './NativeChatMemoryUpdatedRow'
import { NativeChatToolAddedCard } from './NativeChatToolAddedCard'
import { NativeChatSentFilesCard } from './NativeChatSentFilesCard'
import { ChatFileEditLine } from './media/files/versions/ChatFileEditLine'
import { NativeChatSentSessionRequest } from './messages/events/NativeChatSentSessionRequest'
import { connectorOffered } from '../bots/connectors/bot-connectors'

export type NativeChatBotCardContext = {
  messageId: string
  timestamp: number | null
  /** The host's line, for a bot this window doesn't list. */
  fallback: string
}

export type NativeChatBlockBotCard = {
  [K in NativeChatBlockBotCardKind]: { kind: K; value: NativeChatBotCardValues[K] }
}[NativeChatBlockBotCardKind]

const DESKTOP_BOT_CARDS: {
  [K in NativeChatBlockBotCardKind]: (
    card: NativeChatBotCardValues[K],
    context: NativeChatBotCardContext
  ) => React.JSX.Element | null
} = {
  memoryUpdated: (note) => <NativeChatMemoryUpdatedRow note={note} />,
  // APIMes: Slack and Linear have nothing to connect to (bot-connectors.ts); GitHub's card always shows,
  // saying what the host's Studio subscription allows.
  connectorOffer: (offer, { messageId, fallback }) =>
    offer.source === 'github' || connectorOffered(offer.source) ? (
      <NativeChatConnectorOfferCard offer={offer} messageId={messageId} fallback={fallback} />
    ) : null,
  importPlan: (plan, { messageId }) => (
    <NativeChatImportPlanCard plan={plan} messageId={messageId} />
  ),
  importDone: (done) => <NativeChatImportDoneCard done={done} />,
  botRequest: (card, { messageId, timestamp, fallback }) => (
    <NativeChatBotRequestCard
      card={card}
      cardId={messageId}
      timestamp={timestamp}
      fallback={fallback}
    />
  ),
  sentFiles: (sent) => <NativeChatSentFilesCard sent={sent} />,
  fileEdit: (edit) => <ChatFileEditLine edit={edit} />,
  sentSessionRequest: (card, { timestamp }) => (
    <NativeChatSentSessionRequest card={card} timestamp={timestamp} />
  ),
  googleSetup: (card, { fallback }) => <GoogleSetupChatCard card={card} fallback={fallback} />,
  composioSetup: (card, { fallback }) => <ComposioSetupChatCard card={card} fallback={fallback} />,
  createOffer: (offer, { messageId, fallback }) => (
    <NativeChatBotCreateOfferCard offer={offer} messageId={messageId} fallback={fallback} />
  )
}

function drawCard<K extends NativeChatBlockBotCardKind>(
  card: { kind: K; value: NativeChatBotCardValues[K] },
  context: NativeChatBotCardContext
): React.JSX.Element | null {
  const draw: (
    value: NativeChatBotCardValues[K],
    context: NativeChatBotCardContext
  ) => React.JSX.Element | null = DESKTOP_BOT_CARDS[card.kind]
  return draw(card.value, context)
}

export function NativeChatBotBlockCardSurface({
  card,
  context
}: {
  card: NativeChatBlockBotCard
  context: NativeChatBotCardContext
}): React.JSX.Element | null {
  const reason = useChatMemberReason()
  // These only show something, or ask the person who reads them.
  const open = ['memoryUpdated', 'botRequest', 'sentFiles', 'sentSessionRequest'].includes(
    card.kind
  )
  return (
    <BotMemberLimited reason={open ? null : reason}>{drawCard(card, context)}</BotMemberLimited>
  )
}

export function NativeChatMessageBotCardSurface({
  card,
  timestamp
}: {
  card: NativeChatMessageBotCard
  timestamp: number | null
}): React.JSX.Element {
  const reason = useChatMemberReason()
  switch (card.kind) {
    case 'toolAdded':
      return (
        <BotMemberLimited reason={reason}>
          <NativeChatToolAddedCard added={card.value} timestamp={timestamp} />
        </BotMemberLimited>
      )
  }
}
