// Activity's Chats on the phone: the desktop's tree, each chat with its workers one level down.
import { memo, useCallback, useEffect, useMemo, useState } from 'react'
import { Text, View } from 'react-native'
import { CircleAlert } from '../../components/icons/app-icons'
import { MobileNoMatchState, MobileStateView } from '../../components/feedback/MobileStateView'
import { PressWash } from '../../components/list/PressWash'
import { SectionHeader, SessionRowLine, SessionRowText } from '../../components/list/ListGroup'
import { AgentAgedPressable, useAgentAge } from '../../agents/presentation/AgentRelativeTime'
import { AgentSpinner, type AgentSpinnerStatus } from '../../agents/presentation/AgentSpinner'
import { homeListStylesSheet } from '../../home/home-list-styles'
import { triggerMediumImpact } from '../../platform/haptics/haptics'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { spacing } from '../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'
import {
  CHAT_TREE_CAPS,
  botOwnChatTree,
  chatFoldCounts,
  chatFoldSummary,
  type BotChatTreeChat,
  type BotChatTreeWorker
} from '../../../../src/shared/bots/chat-tree/bot-chat-tree'
import {
  BOT_CHAT_TREE_FIRST_SHOWN,
  botChatIsOpen,
  botChatListView,
  botChatMoreMatchesNote,
  botChatPlace,
  botChatTreeSlice,
  botChatTreeStepIsPartial,
  nextFinishedStep,
  type BotChatSearchHit,
  type BotChatTreeShown
} from '../../../../src/shared/bots/chat-tree/bot-chat-tree-view'
import { setBotChatFold, useBotChatFold } from './bot-chat-fold-store'
import {
  createBotChatSearchHook,
  type BotChatSearchAsk
} from '../../../../src/shared/bots/chats/use-bot-chat-search'
import { MobileBotTextButton } from '../core/MobileBotTextButton'
import { shownBotChatTitle } from './bot-chat-title'
import { ChatBadgedIcon, useMobileBotChatLabel } from './MobileBotChatLeading'
import { MobileBotChatRunRows } from './MobileBotChatRunRows'
import { MobileBotChatMenu } from './MobileBotChatDelete'
import { MobileBotWorkerRow, type TreeBot } from './MobileBotWorkerRow'
import { shownTeammateName } from '../../../../src/shared/bots/sharing/shared-person-name'
import type { Translate } from '../../i18n/mobile-i18n'

const useBotChatSearch = createBotChatSearchHook({ useCallback, useEffect, useMemo, useState })

/** What a chat's row says in place of its line and time: a message of theirs held for its host. */
export type BotChatTreeNote = (
  chat: BotChatTreeChat
) => { line: string; aside: React.ReactNode } | null

export type BotChatTreeActions = {
  openChat: (chat: BotChatTreeChat) => void
  /** False for a chat that can't open now: its row shows disabled, as a worker's that can't. */
  opens?: (chat: BotChatTreeChat) => boolean
  /** Absent where this phone can't open a worker. */
  openWorker?: (worker: BotChatTreeWorker) => void
  /** Asks, then deletes the chat; absent where the host can't. */
  deleteChat?: (chat: BotChatTreeChat) => void
}

/** The other person a chat is with; null for the reader's own. */
const chatPersonName = (bot: TreeBot, chat: BotChatTreeChat, t: Translate): string | null =>
  chat.person && chat.person.accountId !== bot.shareViewer?.accountId
    ? shownTeammateName(chat.person.name, t)
    : null

/** A chat's state in the slot every row leads with, as Sessions shows an agent's. */
export function chatGlyph(
  chat: Pick<BotChatTreeChat, 'live' | 'waitsOnBackground'>
): AgentSpinnerStatus {
  if (chat.live === 'needs-you') {
    return 'permission'
  }
  return chat.live === 'idle' ? 'inactive' : chat.waitsOnBackground ? 'monitoring' : 'working'
}

export function replyingLine(chat: Pick<BotChatTreeChat, 'waitsOnBackground'>, t: Translate) {
  return chat.waitsOnBackground
    ? t('bots.activity.waitsOnBackground', 'Waiting on its background task')
    : t('bots.chats.replying', 'Replying…')
}

/** `who`: the person to name first, where the list mixes people's chats. */
function useChatLine(bot: TreeBot, chat: BotChatTreeChat, who: string | null): string {
  const t = useMobileTranslation()
  const named = (text: string) => (who ? `${who} · ${text}` : text)
  if (chat.live === 'replying') {
    return named(replyingLine(chat, t))
  }
  const place = botChatPlace(chat)
  if (chat.live === 'needs-you') {
    const waiting = t('bots.chats.waiting', 'Waiting for you')
    return named(place ? `${place} · ${waiting}` : waiting)
  }
  const preview =
    // Its computer already sends this as plain text.
    chat.preview ??
    (chat.origin === 'home'
      ? t('bots.chats.sayHi', 'Say hi to {{name}}', { name: bot.name })
      : t('bots.chats.noMessages', 'No messages yet'))
  return [who, place, chat.closed ? t('bots.chats.closedShort', 'closed') : null, preview]
    .filter(Boolean)
    .join(' · ')
}

function StepLink({ label, onPress }: { label: string; onPress: () => void }) {
  const styles = useThemedStyles(stylesSheet)
  return (
    <View style={styles.step}>
      <MobileBotTextButton label={label} onPress={onPress} />
    </View>
  )
}

const ChatGroup = memo(function ChatGroup({
  bot,
  hostKey,
  chat,
  matches,
  loadMore,
  actions,
  note,
  grouped,
  underNewerRun
}: {
  bot: TreeBot
  hostKey: string
  chat: BotChatTreeChat
  matches: ReadonlySet<string> | null
  loadMore: (chatId: string) => void
  actions: BotChatTreeActions
  note: ReturnType<BotChatTreeNote>
  /** Its heading already says whose chat it is. */
  grouped: boolean
  /** An older run in its newest run's open fold, whose icon stands for it. */
  underNewerRun: boolean
}) {
  const t = useMobileTranslation()
  const styles = useThemedStyles(stylesSheet)
  const rowStyles = useThemedStyles(homeListStylesSheet)
  const fold = useBotChatFold(hostKey, bot.id, chat.chatId)
  const [shown, setShown] = useState<BotChatTreeShown>(BOT_CHAT_TREE_FIRST_SHOWN)
  const hasWorkers = chat.runningTotal + chat.finishedTotal > 0
  const open = botChatIsOpen(chat, fold, matches !== null)
  const slice = botChatTreeSlice(chat, shown, matches)
  const title = shownBotChatTitle(chat, t, bot.shareViewer?.ownerHomeSessionId)
  const age = useAgentAge(chat.lastActiveAt)
  const counts = chatFoldCounts(chat)
  const workersTotal = chat.runningTotal + chat.finishedTotal
  const sharedWith = (grouped ? null : chatPersonName(bot, chat, t)) ?? undefined
  const label = useMobileBotChatLabel({ ...chat, sharedWith }, title)
  // A terminal run with no workspace has nothing the phone can open.
  const unopenable = chat.run !== undefined && !(chat.run.worktreeId && actions.openWorker)
  const chatLine = useChatLine(bot, chat, chat.homeOf ? null : (sharedWith ?? null))
  const line = unopenable
    ? t(
        'bots.chats.terminalRunDesktopOnly',
        'Terminal run · open it in Automations on the computer'
      )
    : chatLine
  const showEarlier = () => {
    const next = nextFinishedStep(chat, shown.finished)
    if (next.read) {
      loadMore(chat.chatId)
    }
    setShown({ ...shown, finished: next.shown })
  }
  const { openWorker } = actions
  const worker = (each: BotChatTreeWorker) => (
    <MobileBotWorkerRow
      key={each.key}
      bot={bot}
      worker={each}
      onOpen={openWorker && each.worktreeId ? () => openWorker(each) : undefined}
    />
  )
  const opens = actions.opens?.(chat) ?? true
  const inert = unopenable || !opens
  const shownLine = note?.line ?? line
  const openRow = () => openChat(chat, actions)
  return (
    <>
      <MobileBotChatMenu chat={chat} onOpen={openRow} onDelete={actions.deleteChat}>
        {(onLongPress) => (
          <AgentAgedPressable
            at={chat.lastActiveAt}
            spokenLabel={(when) =>
              [
                label,
                chat.unread ? t('bots.chats.unread', 'Unread') : null,
                // The label says a live chat's state already.
                chat.live === 'idle' || note ? shownLine : null,
                when
              ]
                .filter(Boolean)
                .join(', ')
            }
            accessibilityRole="button"
            accessibilityState={{ disabled: inert }}
            disabled={inert}
            onPress={openRow}
            onLongPress={
              onLongPress
                ? () => {
                    triggerMediumImpact()
                    onLongPress()
                  }
                : undefined
            }
            delayLongPress={400}
            style={[rowStyles.row, !opens && rowStyles.rowDisabled]}
          >
            {({ pressed }) => (
              <>
                {pressed ? <PressWash /> : null}
                <View
                  style={rowStyles.status}
                  aria-hidden
                  importantForAccessibility="no-hide-descendants"
                >
                  <AgentSpinner status={chatGlyph(chat)} largeQuestion />
                </View>
                <SessionRowText
                  title={title}
                  heavy={chat.unread || chat.live === 'needs-you'}
                  badge={
                    chat.unseen ? (
                      <Text style={styles.newTag}>{t('bots.chats.newTag', 'New')}</Text>
                    ) : null
                  }
                  mark={
                    underNewerRun ? null : (
                      <ChatBadgedIcon
                        origin={chat.origin}
                        live="idle"
                        homeOf={chat.homeOf}
                        sharedWith={sharedWith}
                      />
                    )
                  }
                  line={shownLine ? <SessionRowLine text={shownLine} /> : null}
                  aside={note?.aside ?? age}
                  workers={
                    hasWorkers && !matches
                      ? {
                          label: counts
                            ? chatFoldSummary(t, counts)
                            : workersTotal === 1
                              ? t('agents.list.workers_one', '{{count}} worker', {
                                  count: workersTotal
                                })
                              : t('agents.list.workers_other', '{{count}} workers', {
                                  count: workersTotal
                                }),
                          needYou: null,
                          open,
                          onToggle: () =>
                            setBotChatFold(hostKey, bot.id, chat.chatId, open ? 'folded' : 'open')
                        }
                      : null
                  }
                />
              </>
            )}
          </AgentAgedPressable>
        )}
      </MobileBotChatMenu>
      {open ? slice.running.map(worker) : null}
      {open && slice.moreRunning > 0 ? (
        <StepLink
          label={
            botChatTreeStepIsPartial(slice.moreRunning)
              ? t('bots.chats.moreRunningStep', 'Show 8 more · {{count}} more running', {
                  count: slice.moreRunning
                })
              : t('bots.chats.moreRunning', 'Show {{count}} more running', {
                  count: slice.moreRunning
                })
          }
          onPress={() => setShown({ ...shown, running: shown.running + CHAT_TREE_CAPS.step })}
        />
      ) : null}
      {open ? slice.finished.map(worker) : null}
      {open && slice.earlier > 0 ? (
        <StepLink
          label={
            botChatTreeStepIsPartial(slice.earlier)
              ? t('bots.chats.earlierStep', 'Show 8 more · {{count}} earlier', {
                  count: slice.earlier
                })
              : t('bots.chats.earlier', 'Show {{count}} earlier', { count: slice.earlier })
          }
          onPress={showEarlier}
        />
      ) : null}
      {open && slice.stepped ? (
        <StepLink
          label={t('bots.chats.showFewer', 'Show fewer')}
          onPress={() => setShown(BOT_CHAT_TREE_FIRST_SHOWN)}
        />
      ) : null}
    </>
  )
})

/** A chat opens as the desktop's do; a terminal run has no chat, so its terminal opens, as a worker's does. */
function openChat(chat: BotChatTreeChat, actions: BotChatTreeActions) {
  const { run } = chat
  if (!run) {
    actions.openChat(chat)
  } else if (run.worktreeId) {
    actions.openWorker?.({
      key: chat.chatId,
      title: chat.title,
      state: chat.live === 'idle' ? 'done' : 'running',
      startedAt: chat.lastActiveAt,
      worktreeId: run.worktreeId,
      ...(run.paneKey ? { paneKey: run.paneKey } : {})
    })
  }
}

/** The bot's own chats, as the tree lists them: a group room session's row stays out, its workers
 *  under Home Chat, as on the desktop. */
export function botOwnChats(chats: readonly BotChatTreeChat[]): BotChatTreeChat[] {
  return botOwnChatTree({ chats: [...chats], workspaceChats: {} }).chats
}

/** Whether the bot's own chats are more than Home alone, so a search has something to find. */
export function botChatTreeSearchable(ownChats: readonly BotChatTreeChat[]): boolean {
  const [first] = ownChats
  return (
    !!first &&
    (ownChats.length > 1 || first.origin !== 'home' || first.runningTotal + first.finishedTotal > 0)
  )
}

/** The bot's chats, Home first, each opening as the desktop's do; the panel's bottom bar searches them. */
export function MobileBotChatTree({
  bot,
  hostKey,
  chats,
  loadMore,
  search,
  query,
  onClearSearch,
  actions,
  heading,
  note
}: {
  bot: TreeBot
  /** The phone's key for the bot's host; folds are kept under it. */
  hostKey: string
  /** The bot's own chats (`botOwnChats`), in tree order. */
  chats: readonly BotChatTreeChat[]
  loadMore: (chatId: string) => void
  /** Asks the bot's host to search every chat and worker. */
  search: BotChatSearchAsk
  /** The panel's search bar's text. */
  query: string
  onClearSearch?: () => void
  actions: BotChatTreeActions
  /** In place of Chats and its count, with no search: a list of one person's chats. */
  heading?: string
  note?: BotChatTreeNote
}) {
  const t = useMobileTranslation()
  const styles = useThemedStyles(stylesSheet)
  const [steps, setSteps] = useState(0)
  const searchState = useBotChatSearch(search, chats, query)
  const view = useMemo(() => {
    const held = (chat: BotChatTreeChat) => Boolean(note?.(chat))
    return botChatListView(chats, { steps, query, search: searchState, held })
  }, [chats, steps, query, searchState, note])
  const row = ({ chat, matches }: BotChatSearchHit, underNewerRun: boolean) => (
    <ChatGroup
      key={chat.chatId}
      bot={bot}
      hostKey={hostKey}
      chat={chat}
      matches={matches}
      loadMore={loadMore}
      actions={actions}
      note={note?.(chat) ?? null}
      grouped={heading !== undefined}
      underNewerRun={underNewerRun}
    />
  )
  if (searchState && !view.found.length) {
    if (view.noMatch) {
      return (
        <MobileNoMatchState
          message={t('bots.chats.noResults', 'Try a different chat or worker name.')}
          onClear={onClearSearch}
        />
      )
    }
    if (view.searchFailed) {
      return (
        <MobileStateView
          icon={CircleAlert}
          title={t('bots.chats.searchFailedTitle', 'Couldn’t search chats')}
          action={{ label: t('bots.chats.searchRetry', 'Try again'), onPress: searchState.retry }}
        />
      )
    }
    return (
      <MobileStateView loading title={t('bots.chats.searching', 'Searching chats and workers…')} />
    )
  }
  return (
    <View>
      <SectionHeader
        title={heading ?? t('bots.chats.title', 'Chats')}
        count={
          heading || searchState?.pending
            ? undefined
            : searchState
              ? view.found.length + view.moreMatches
              : chats.length
        }
      />
      <MobileBotChatRunRows hits={view.found} renderHit={row} />
      {!searchState?.pending && view.moreMatches > 0 ? (
        <Text style={styles.note}>{botChatMoreMatchesNote(t, view.moreMatches)}</Text>
      ) : null}
      {!searchState && heading === undefined && !botChatTreeSearchable(chats) ? (
        <Text style={styles.note}>
          {t(
            'bots.chats.empty',
            'Side chats, Slack and Linear threads and automation runs show up here, each with the workers it starts.'
          )}
        </Text>
      ) : null}
      {!searchState && (view.older > 0 || steps > 0) ? (
        <View style={styles.links}>
          {view.older > 0 ? (
            <MobileBotTextButton
              label={
                view.lastStep
                  ? t('bots.chats.older', 'Show {{count}} older', { count: view.older })
                  : t('bots.chats.olderStep', 'Show 8 more · {{count}} older', {
                      count: view.older
                    })
              }
              onPress={() => setSteps(steps + 1)}
            />
          ) : null}
          {steps > 0 ? (
            <MobileBotTextButton
              label={t('bots.chats.showFewer', 'Show fewer')}
              onPress={() => setSteps(0)}
            />
          ) : null}
        </View>
      ) : null}
    </View>
  )
}

const stylesSheet = themedStyleSheet((colors) => ({
  step: { paddingLeft: spacing.xl + spacing.md, paddingVertical: 2 },
  note: {
    fontSize: 12,
    color: colors.textMuted,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm
  },
  newTag: {
    fontSize: 11,
    fontWeight: '600',
    color: colors.textPrimary,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    borderRadius: 4,
    paddingHorizontal: 4
  },
  links: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs, paddingTop: spacing.xs }
}))
