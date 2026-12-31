import { useMemo, useState } from 'react'
import { View } from 'react-native'
import { agentListPreview } from '../agents/agent-list-row-text'
import type { AgentListRowHandlers } from '../agents/agent-row-swipe-actions'
import { mobileBotAvatarSource } from '../bots/host-bot-row-facts'
import { MobileBotAvatar } from '../bots/avatars/MobileBotAvatar'
import { MobileBotFaceStack } from '../bots/avatars/MobileBotFaceStack'
import { BottomDrawer } from '../components/bottom-drawer/BottomDrawer'
import { MobileAgentIcon } from '../components/icons/MobileAgentIcon'
import { ListGroup, LIST_LEADING_SLOT } from '../components/list/ListGroup'
import { SheetHeader } from '../components/nav-bar/SheetHeader'
import { intlLocaleFor } from '../i18n/ui-intl-locale'
import { useMobileTranslation, useMobileUiLocale } from '../i18n/use-mobile-translation'
import { spacing } from '../theme/mobile-theme'
import { formatTimeAgo } from '../worktree/agent-lineage/agent-row-display'
import type { HomeBotRow } from './bots/home-bot-rows'
import { sameNameKeys } from './bots/home-bot-duplicate-names'
import { homeBotPreview } from './bots/home-bot-row-views'
import type { FeedReply } from './feed-replies'
import { MobileHomeFeedAskRow } from './MobileHomeFeedAskRow'
import { MobileHomeSectionHeading } from './MobileHomeSectionHeading'

export function MobileHomeReplies(props: {
  rows: readonly FeedReply[]
  bots: readonly HomeBotRow[]
  now: number
  handlers: AgentListRowHandlers
  onOpenBot: (row: HomeBotRow) => void
}) {
  const t = useMobileTranslation()
  const intlLocale = intlLocaleFor(useMobileUiLocale())
  const [all, setAll] = useState(false)
  const title = t('home.replies.heading', 'Needs you')
  const named = useMemo(() => sameNameKeys(props.bots), [props.bots])
  const close = () => setAll(false)
  function render(reply: FeedReply) {
    const { key, bot, agent } = reply
    if (agent) {
      return (
        <MobileHomeFeedAskRow
          key={key}
          agent={agent}
          handlers={props.handlers}
          leading={
            <MobileAgentIcon
              agentId={agent.entry.agent.agentType ?? 'terminal'}
              size={LIST_LEADING_SLOT}
            />
          }
          title={agent.title}
          ask={agentListPreview(agent.entry.agent, 'needs-you', agent.title) || title}
          age={agent.timeAt > 0 ? formatTimeAgo(agent.timeAt, props.now, t) : ''}
          more={0}
          onPress={() => {
            close()
            props.handlers.onOpen(agent)
          }}
        />
      )
    }
    const chat = reply.chat
    return (
      <MobileHomeFeedAskRow
        key={key}
        title={named.has(key) ? `${bot.title} · ${bot.hostLabel}` : bot.title}
        leading={
          bot.kind === 'group' ? (
            <MobileBotFaceStack faces={bot.faces} slot={LIST_LEADING_SLOT} />
          ) : (
            <MobileBotAvatar
              avatar={
                bot.kind === 'bot' ? mobileBotAvatarSource(bot.bot, bot.computerKey) : bot.avatar
              }
              size={LIST_LEADING_SLOT}
              circular
            />
          )
        }
        ask={
          (chat && agentListPreview(chat.entry.agent, 'needs-you', chat.title)) ||
          homeBotPreview(bot, t, intlLocale) ||
          title
        }
        age={chat && chat.timeAt > 0 ? formatTimeAgo(chat.timeAt, props.now, t) : (bot.age ?? '')}
        more={chat ? Math.max(0, bot.needsYou - 1) : 0}
        onPress={() => {
          close()
          if (chat) {
            props.handlers.onOpen(chat)
          } else {
            props.onOpenBot(bot)
          }
        }}
      />
    )
  }
  return (
    <>
      <MobileHomeSectionHeading
        flush
        first
        title={title}
        count={props.rows.length}
        aside={t('home.replies.seeAll', 'See all')}
        onAsidePress={() => setAll(true)}
      />
      <ListGroup>{props.rows.slice(0, 3).map(render)}</ListGroup>
      <BottomDrawer visible={all} onClose={close}>
        <SheetHeader title={title} onClose={close} />
        <View style={{ padding: spacing.lg }}>
          <ListGroup>{all ? props.rows.map(render) : null}</ListGroup>
        </View>
      </BottomDrawer>
    </>
  )
}
