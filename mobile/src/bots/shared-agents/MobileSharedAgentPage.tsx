// A shared agent's page on a teammate's phone: who shares it, then its chats by whose they are. It opens
// while the owner's computer is away too, saying so; a message sent then waits for it.
import { useCallback, useMemo, useState } from 'react'
import { Animated as ScrollAnimated, View } from 'react-native'
import { useLocalSearchParams } from 'expo-router'
import { ChevronLeft, MessagesSquare, SquarePen } from '../../components/icons/app-icons'
import { MobileLoadErrorState, MobileStateView } from '../../components/feedback/MobileStateView'
import { RouteBadge } from '../../components/host-connection/RouteBadge'
import { ListGroup, ListRow } from '../../components/list/ListGroup'
import { NavBar, useNavBarScrollDivider } from '../../components/nav-bar/NavBar'
import { NavBarButton } from '../../components/nav-bar/NavBarButton'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useAppActive } from '../../hooks/use-now'
import { useRouteShown } from '../../navigation/route-shown'
import { useLastConnectedAt } from '../../transport/connection/client-context-connection-metrics'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { useRouteHandoff } from '../../navigation/route-handoff'
import { layout, spacing } from '../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'
import { botSessionStart } from '../core/bot-sheet-operations'
import { sharedAgentAvatar } from './shared-agent-bot-read'
import { hostBotsKey, openBotHomeChat } from '../core/host-bots-read'
import type { BotChatTreeChat } from '../../../../src/shared/bots/chat-tree/bot-chat-tree'
import { MobileBotChatTree, type BotChatTreeNote } from '../chat-tree/MobileBotChatTree'
import { usePhoneBotChatTree } from '../chat-tree/use-phone-bot-chat-tree'
import { shownBotChatTitle } from '../chat-tree/bot-chat-title'
import { BOT_INLINE_FACE, MobileBotAvatar } from '../avatars/MobileBotAvatar'
import { MobileSharedChatMark } from '../sharing/MobileSharedChatMark'
import {
  MobileSharedAgentOfflineLine,
  MobileSharedAgentUnavailable
} from './MobileSharedAgentChrome'
import { MobileNativeChatDeliveryNotice } from '../../session/native-chat/transcript/notices/MobileNativeChatDeliveryNotice'
import {
  sharedAgentChatGroups,
  sharedAgentChatHeld,
  sharedAgentChats,
  sharedAgentChatsEmpty,
  type SharedAgentChatGroup
} from './shared-agent-chat-held'
import { sharedAgentIdentity } from './shared-agent-identity'
import { sharedAgentChatHref } from './shared-agent-chat-href'
import { useSharedAgentPage } from './use-shared-agent-page'
import type { BotChatSearchAsk } from '../../../../src/shared/bots/chats/use-bot-chat-search'
import {
  shownOwnerName,
  shownTeammateName
} from '../../../../src/shared/bots/sharing/shared-person-name'

// The name card's bottom edge before its first layout.
const FALLBACK_CARD_BOTTOM = 84

export function MobileSharedAgentPage() {
  const params = useLocalSearchParams<{ hostId: string; environmentId: string }>()
  const page = useSharedAgentPage(params.hostId, params.environmentId)
  const view = page.kind === 'agent' ? page.view : null
  return (
    <SharedAgentDetail
      key={view ? sharedAgentIdentity(params.hostId, view) : page.kind}
      params={params}
      page={page}
    />
  )
}

function SharedAgentDetail({
  params,
  page
}: {
  params: { hostId: string; environmentId: string }
  page: ReturnType<typeof useSharedAgentPage>
}) {
  const t = useMobileTranslation()
  const styles = useThemedStyles(stylesSheet)
  const insets = useSafeAreaInsets()
  const router = useRouteHandoff()
  const [cardBottom, setCardBottom] = useState(FALLBACK_CARD_BOTTOM)
  const { dividerOpacity, titleOpacity, scrollProps } = useNavBarScrollDivider(cardBottom)
  const agent = page.kind === 'agent' ? page : null
  const shown = useRouteShown()
  const active = useAppActive()
  const showing = active && shown
  const lastConnectedAt = useLastConnectedAt(showing && agent?.live ? params.hostId : undefined)
  const tree = usePhoneBotChatTree({
    client: agent?.client ?? null,
    botId: agent?.view.botId ?? '',
    showing,
    reads: lastConnectedAt ?? 0,
    // While away the phone answers once from the host's last list.
    followReplies: agent?.live
  })
  const held = agent?.view.held
  const listed = tree.kind === 'tree' ? tree.chats : null
  const chats = useMemo(() => sharedAgentChats(listed ?? [], held ?? []), [listed, held])
  const groups = useMemo(
    () => sharedAgentChatGroups(chats, agent?.view.accountId),
    [chats, agent?.view.accountId]
  )
  const note = useCallback<BotChatTreeNote>(
    (chat) => {
      const word = sharedAgentChatHeld(held ?? [], chat.chatId)
      return word
        ? {
            line: word.text,
            aside: (
              <MobileNativeChatDeliveryNotice
                notice={
                  word.state === 'waiting'
                    ? { text: t('chat.sharedHeld.waitingShort', 'Waiting'), waiting: true }
                    : { text: t('chat.sharedHeld.notSent', 'Not sent'), waiting: false }
                }
              />
            )
          }
        : null
    },
    [held, t]
  )
  const back = () => router.back()
  const open = (sessionId: string, title?: string) =>
    router.push(sharedAgentChatHref(params.hostId, params.environmentId, sessionId, title))
  const startChat = async () => {
    if (!agent?.client) {
      return
    }
    const { sessionId } = botSessionStart.interpret(
      await botSessionStart.request(agent.client, { botId: agent.view.botId })
    )
    open(sessionId)
  }
  // Their Home row before its first open has no chat yet: the host starts it, then it opens. Away, the
  // host can't start one, so the row shows disabled.
  const unmadeHome = (chat: BotChatTreeChat) => chat.origin === 'home' && !chat.chatId
  const opens = (chat: BotChatTreeChat) => !unmadeHome(chat) || agent?.live === true
  const openChat = (chat: BotChatTreeChat) => {
    const title =
      chat.origin === 'home' || chat.title
        ? shownBotChatTitle(chat, t, agent?.bot?.shareViewer?.ownerHomeSessionId)
        : undefined
    if (!unmadeHome(chat)) {
      open(chat.chatId, title)
      return
    }
    if (!agent?.client || !agent.live) {
      return
    }
    void openBotHomeChat(agent.client, agent.view.botId)
      .then((opened) => {
        if ('sessionId' in opened) {
          open(opened.sessionId, title)
        }
      })
      .catch(() => {})
  }
  if (page.kind !== 'agent') {
    return <MobileSharedAgentUnavailable page={page} onBack={back} />
  }
  const { view, bot } = page
  const name = bot?.name ?? view.botName
  const owner = shownOwnerName(view.ownerName, t)
  const sharedBy = t('bots.share.sharedBy', 'Shared by {{name}}', { name: owner })
  const newChat = t('bots.shared.newChat', 'New chat')
  const start = () => void startChat().catch(() => {})
  // Away, a new chat can only wait for the host when its messages are held.
  const canStart = page.live || view.holds
  const headings: Record<SharedAgentChatGroup['whose'], (name?: string) => string> = {
    viewer: () => t('bots.shared.yourChats', 'Your chats'),
    owner: () => t('bots.shared.personChats', '{{name}}’s chats', { name: owner }),
    teammate: (person) =>
      t('bots.shared.personChats', '{{name}}’s chats', { name: shownTeammateName(person, t) }),
    unsaid: () => t('bots.chats.title', 'Chats')
  }
  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      <NavBar
        grouped
        dividerOpacity={dividerOpacity}
        leading={
          <NavBarButton
            icon={ChevronLeft}
            accessibilityLabel={t('bots.shared.back', 'Back to bots')}
            onPress={back}
          />
        }
        title={name}
        titleOpacity={titleOpacity}
        trailing={
          <NavBarButton
            icon={SquarePen}
            accessibilityLabel={newChat}
            disabled={!canStart}
            onPress={start}
          />
        }
      />
      <ScrollAnimated.ScrollView
        {...scrollProps}
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + spacing.xl }]}
      >
        <View
          style={styles.agent}
          onLayout={({ nativeEvent: { layout: card } }) => setCardBottom(card.y + card.height)}
        >
          <ListGroup>
            <ListRow
              title={name}
              emphasis="content"
              wrapTitle
              titleLines={2}
              leading={
                <MobileBotAvatar
                  avatar={sharedAgentAvatar(params.hostId, view, bot)}
                  size={BOT_INLINE_FACE}
                  onCard
                />
              }
              detail={
                <View style={styles.shared}>
                  {view.route ? (
                    <RouteBadge iconOnly status={view.route === 'peer' ? 'p2p' : view.route} />
                  ) : null}
                  <MobileSharedChatMark label={sharedBy} />
                </View>
              }
              accessible
              accessibilityLabel={`${name}, ${sharedBy}`}
            />
          </ListGroup>
        </View>
        {page.live ? null : <MobileSharedAgentOfflineLine view={view} />}
        {tree.kind === 'loading' && chats.length === 0 ? (
          <MobileStateView loading title={t('bots.chats.loading', 'Loading chats…')} />
        ) : tree.kind === 'failed' && chats.length === 0 ? (
          // Away, the line above already says why.
          page.live ? (
            <MobileLoadErrorState
              error={null}
              title={t('bots.chats.readFailedTitle', 'Couldn’t load chats')}
              onRetry={tree.retry}
            />
          ) : null
        ) : sharedAgentChatsEmpty(chats) ? (
          <MobileStateView
            icon={MessagesSquare}
            title={t('bots.chats.none', 'No chats yet')}
            message={t('bots.chats.noneBody', 'Conversations with {{bot}} will appear here.', {
              bot: name
            })}
            action={canStart ? { label: newChat, onPress: start } : null}
          />
        ) : (
          groups.map((group) => (
            <MobileBotChatTree
              key={group.person?.accountId ?? group.whose}
              bot={{ id: view.botId, name, shareViewer: bot?.shareViewer }}
              hostKey={hostBotsKey(params.hostId, `runtime:${view.environmentId}`)}
              chats={group.chats}
              loadMore={tree.kind === 'tree' ? tree.loadMore : () => {}}
              search={tree.kind === 'tree' ? tree.search : NO_SEARCH}
              query=""
              actions={{ openChat, opens }}
              heading={headings[group.whose](group.person?.name)}
              note={note}
            />
          ))
        )}
      </ScrollAnimated.ScrollView>
    </View>
  )
}

// Their list has no search field (see `heading`), so nothing asks it.
const NO_SEARCH: BotChatSearchAsk = async () => ({ chats: [], matches: [], more: 0 })

const stylesSheet = themedStyleSheet((colors) => ({
  screen: { flex: 1, backgroundColor: colors.groupedPage },
  content: { flexGrow: 1, paddingHorizontal: layout.groupInset },
  agent: { marginTop: spacing.sm },
  shared: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, maxWidth: '100%' }
}))
