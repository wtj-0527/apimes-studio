import { View } from 'react-native'
import { AgentAgedPressable, useAgentAge } from '../../agents/presentation/AgentRelativeTime'
import { AgentSpinner } from '../../agents/presentation/AgentSpinner'
import { MobileBotAvatar } from '../../bots/avatars/MobileBotAvatar'
import { chatGlyph, replyingLine } from '../../bots/chat-tree/MobileBotChatTree'
import { shownBotChatTitle } from '../../bots/chat-tree/bot-chat-title'
import { sharedAgentChatHref } from '../../bots/shared-agents/shared-agent-chat-href'
import { SessionRowLine, SessionRowText } from '../../components/list/ListGroup'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { useRouteHandoff } from '../../navigation/route-handoff'
import { useThemedStyles } from '../../theme/themed-styles'
import { homeListStylesSheet } from '../home-list-styles'
import type { SharedHomeThread } from './shared-home-chats'

export function SharedHomeChatRow({ row }: { row: SharedHomeThread }) {
  const t = useMobileTranslation()
  const router = useRouteHandoff()
  const styles = useThemedStyles(homeListStylesSheet)
  const age = useAgentAge(row.timeAt)
  const { chat } = row
  const title = chat.origin === 'home' ? row.botName : shownBotChatTitle(chat, t)
  const line = chat.live === 'replying' ? replyingLine(chat, t) : chat.preview
  return (
    <AgentAgedPressable
      at={row.timeAt}
      spokenLabel={(when) => [title, line, when].filter(Boolean).join(', ')}
      accessibilityRole="button"
      onPress={() =>
        router.push(
          sharedAgentChatHref(
            row.hostId,
            row.environmentId,
            chat.chatId,
            shownBotChatTitle(chat, t)
          )
        )
      }
      style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
    >
      <View style={styles.status}>
        <AgentSpinner status={chatGlyph(chat)} />
      </View>
      <SessionRowText
        title={title}
        heavy={false}
        mark={<MobileBotAvatar avatar={row.avatar} size={16} />}
        line={line ? <SessionRowLine text={line} /> : null}
        aside={age}
        workers={null}
      />
    </AgentAgedPressable>
  )
}
