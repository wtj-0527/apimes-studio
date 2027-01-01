// A bot chat row's leading glyph on the phone: where it came from, its state on the icon's corner.
import { memo, useId } from 'react'
import { View, type ViewStyle } from 'react-native'
import { Circle, Defs, Mask, Rect } from 'react-native-svg'
import { CalendarClock, House, MessageSquare, Users } from '../../components/icons/app-icons'
import {
  AGENT_STATE_DOT_SIZE,
  AgentQuestionIcon,
  AgentStateDot
} from '../../agents/presentation/AgentStateDot'
import {
  AgentWorkingSpinner,
  WORKING_BADGE_SIZE
} from '../../agents/presentation/AgentWorkingSpinner'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import {
  isConnectorChatOrigin,
  type BotChatTreeChat
} from '../../../../src/shared/bots/chat-tree/bot-chat-tree'
import {
  BOT_OWNER_FALLBACK_NAME,
  personHomeName
} from '../../../../src/shared/bots/chats/bot-home-of'
import {
  shownOwnerName,
  shownTeammateName
} from '../../../../src/shared/bots/sharing/shared-person-name'
import type { Translate } from '../../i18n/mobile-i18n'
import { CONNECTOR_SOURCE_NAMES } from '../../../../src/shared/connectors/external-conversation-link'
import {
  MobileConnectorSourceIcon,
  SOURCE_ICON_VIEW_BOX
} from '../connectors/MobileConnectorSourceIcon'

/** A chat's name on screen: a Home's default name in the reader's language, any given name as it is. */
export function shownBotChatTitle(
  chat: Pick<BotChatTreeChat, 'origin' | 'title' | 'homeOf'>,
  t: Translate
): string {
  if (chat.origin === 'home') {
    return t('bots.chats.home', 'Home Chat')
  }
  return chat.homeOf !== undefined && chat.title === personHomeName(chat.homeOf)
    ? t('bots.chats.personHome', '{{name}}’s Home', { name: shownPersonName(chat.homeOf, t) })
    : chat.title || t('bots.chats.untitled', 'New chat')
}

/** Another person by name; the word a host fills in for one without reads in the reader's language. */
const shownPersonName = (name: string, t: Translate) =>
  name === BOT_OWNER_FALLBACK_NAME ? shownOwnerName(name, t) : shownTeammateName(name, t)

type LeadingChat = Pick<
  BotChatTreeChat,
  'origin' | 'live' | 'homeOf' | 'waitsOnBackground' | 'sharedWith'
>

/** The chat's icon always, its state on the icon's corner (as the desktop sidebar's badge). */
export const ChatBadgedIcon = memo(function ChatBadgedIcon({
  homeOf,
  live,
  waitsOnBackground,
  origin: from,
  sharedWith
}: LeadingChat) {
  // Another person's Home Chat draws a house, as the viewer's own does.
  const chat: LeadingChat = homeOf ? { origin: 'home', live } : { origin: from, live, sharedWith }
  const badgeSize =
    chat.live === 'needs-you'
      ? AGENT_STATE_DOT_SIZE
      : waitsOnBackground
        ? MONITORING_BADGE_SIZE
        : WORKING_BADGE_SIZE
  const size = iconSource(chat) ? SOURCE_SIZE : LUCIDE_SIZE
  return (
    <View style={{ width: size, height: size }}>
      <ChatIcon chat={chat} badgeSize={chat.live === 'idle' ? undefined : badgeSize} />
      {chat.live === 'replying' ? (
        waitsOnBackground ? (
          <View style={badgePosition}>
            <AgentStateDot state="monitoring" size={badgeSize} decorative />
          </View>
        ) : (
          <AgentWorkingSpinner size={badgeSize} style={badgePosition} />
        )
      ) : chat.live === 'needs-you' ? (
        <View style={badgePosition}>
          <AgentQuestionIcon size={badgeSize} />
        </View>
      ) : null}
    </View>
  )
})

/** The service whose mark it draws; a teammate's chat draws the people mark whatever it came from. */
function iconSource(chat: LeadingChat) {
  return !chat.sharedWith && isConnectorChatOrigin(chat.origin) ? chat.origin : null
}

const SOURCE_SIZE = 14
const LUCIDE_SIZE = 15
// The badge sits 2 pt past the icon's corner, with a 1 pt gap cut around it.
const MONITORING_BADGE_SIZE = 7
const BADGE_OVERHANG = 2
const badgePosition: ViewStyle = {
  position: 'absolute',
  right: -BADGE_OVERHANG,
  bottom: -BADGE_OVERHANG
}

function useCutout(badgeSize: number | undefined, size: number, viewBox: number) {
  const id = `chat-badge-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`
  if (badgeSize === undefined) {
    return { mask: undefined, defs: null }
  }
  const unit = viewBox / size
  const center = size - (badgeSize / 2 - BADGE_OVERHANG)
  return {
    mask: `url(#${id})`,
    defs: (
      <Defs>
        <Mask id={id} maskUnits="userSpaceOnUse" x={0} y={0} width={viewBox} height={viewBox}>
          <Rect x={0} y={0} width={viewBox} height={viewBox} fill="white" />
          <Circle
            cx={center * unit}
            cy={center * unit}
            r={(badgeSize / 2 + 1) * unit}
            fill="black"
          />
        </Mask>
      </Defs>
    )
  }
}

function ChatIcon({ chat, badgeSize }: { chat: LeadingChat; badgeSize?: number }) {
  const colors = useMobileColors()
  const source = iconSource(chat)
  const { mask, defs } = useCutout(
    badgeSize,
    source ? SOURCE_SIZE : LUCIDE_SIZE,
    source ? SOURCE_ICON_VIEW_BOX[source] : 24
  )
  if (source) {
    return (
      <MobileConnectorSourceIcon source={source} mask={mask}>
        {defs}
      </MobileConnectorSourceIcon>
    )
  }
  if (chat.sharedWith) {
    return (
      <Users size={LUCIDE_SIZE} color={colors.textSecondary} mask={mask}>
        {defs}
      </Users>
    )
  }
  switch (chat.origin) {
    case 'home':
      return (
        <House size={LUCIDE_SIZE} color={colors.textSecondary} mask={mask}>
          {defs}
        </House>
      )
    case 'automation':
      return (
        <CalendarClock size={LUCIDE_SIZE} color={colors.textSecondary} mask={mask}>
          {defs}
        </CalendarClock>
      )
    case 'side':
      return (
        <MessageSquare size={LUCIDE_SIZE} color={colors.textSecondary} mask={mask}>
          {defs}
        </MessageSquare>
      )
  }
}

/** A chat row's spoken name: title, kind, state; the kind skipped when the title already says it. */
export function useMobileBotChatLabel(chat: LeadingChat, title: string): string {
  const t = useMobileTranslation()
  const kind = chat.homeOf
    ? t('bots.chats.personHome', '{{name}}’s Home', { name: shownPersonName(chat.homeOf, t) })
    : chat.sharedWith
      ? t('bots.chats.personChat', '{{name}}’s chat', { name: chat.sharedWith })
      : chat.origin === 'home'
        ? t('bots.chats.home', 'Home Chat')
        : chat.origin === 'slack'
          ? t('bots.chats.kindSlack', 'Slack thread')
          : chat.origin === 'linear'
            ? t('bots.chats.kindLinear', 'Linear issue')
            : chat.origin === 'github'
              ? t('bots.chats.kindGithub', 'GitHub thread')
              : chat.origin === 'plugin'
                ? t('bots.chats.kindPlugin', 'Chat app')
                : isConnectorChatOrigin(chat.origin)
                  ? t('bots.chats.kindConnector', '{{source}} chat', {
                      source: CONNECTOR_SOURCE_NAMES[chat.origin]
                    })
                  : chat.origin === 'automation'
                    ? t('bots.chats.kindAutomation', 'Automation run')
                    : t('bots.chats.kindSide', 'Side chat')
  const state =
    chat.live === 'replying'
      ? chat.waitsOnBackground
        ? t('bots.activity.waitsOnBackground', 'Waiting on its background task')
        : t('bots.chats.replyingState', 'Replying')
      : chat.live === 'needs-you'
        ? t('bots.chats.waiting', 'Waiting for you')
        : null
  return [title, kind === title ? null : kind, state].filter(Boolean).join(', ')
}
