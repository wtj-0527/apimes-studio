import { Fragment, memo, useMemo, useState } from 'react'
import { Users, Pin } from '../../components/icons/app-icons'
import { botHomeWorktreeId } from '../../bots/core/host-bots-read'
import { mobileBotRowLimitAndPane } from '../../bots/mobile-bot-row-line'
import { useMobileBotUsageLimitStop } from '../../bots/core/use-mobile-bot-usage-limit-stop'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../src/shared/execution-host/execution-host'
import { MobileBotRowView } from '../../bots/MobileBotRowView'
import { intlLocaleFor } from '../../i18n/ui-intl-locale'
import { useMobileTranslation, useMobileUiLocale } from '../../i18n/use-mobile-translation'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import type { HomeBotRow, HomeBots } from './home-bot-rows'
import { homeBotPreview } from './home-bot-row-views'
import { folderPinKey, toggleHomeBotPin, useHomeBotPinKeys } from './home-bot-pins'
import { areStructurallyEqual } from '../../worktree/catalog/structural-equality'
import { mobileBotAvatarSource } from '../../bots/host-bot-row-facts'
import { MobileBotFaceStack } from '../../bots/avatars/MobileBotFaceStack'
import {
  MobileBotNeedsYouCount,
  MobileBotRowAvatar,
  MobileBotRowStatus
} from '../../bots/MobileBotRowBadges'
import { useWindowDimensions, View } from 'react-native'
import { botSearchTextMatcher } from '../../../../src/shared/bots/sidebar/bot-sidebar-search'
import { arrangeByFolders } from '../../../../src/shared/bots/folders/bot-folder-mirror'
import { spacing } from '../../theme/mobile-theme'
import { useThemedStyles } from '../../theme/themed-styles'
import { homeListStylesSheet } from '../home-list-styles'
import { sameNameKeys } from './home-bot-duplicate-names'
import type { HomeBotFolder } from './home-bot-folders'
import { type ListOrderHold, useHeldListOrder } from '../tabs/use-list-order-hold'
import { MobileHomeBotFolderRow } from './MobileHomeBotFolderRow'

export { spansComputers } from './home-bot-duplicate-names'

/** A bot or room on Home: the computer's Bots row. */
function HomeBotRowComponent(props: {
  row: HomeBotRow
  divider: boolean
  /** It sits on Feed's grouped panel, which its status ring matches. */
  grouped?: boolean
  /** Another row in its list has the same name on another computer, so its line names its own. */
  nameComputer?: boolean
  onOpen: (row: HomeBotRow, paneKey?: string) => void
}) {
  const colors = useMobileColors()
  const pinned = useHomeBotPinKeys().includes(props.row.key)
  const t = useMobileTranslation()
  const intlLocale = intlLocaleFor(useMobileUiLocale())
  const { row } = props
  const surface = props.grouped ? colors.sheetGroup : undefined
  // A kept row (no dot) isn't live, and a server's sessions aren't on its paired computer's feed.
  const live =
    row.kind === 'bot' && row.dot !== null && row.executionHost === LOCAL_EXECUTION_HOST_ID
  const homeId = row.kind === 'bot' ? botHomeWorktreeId(row.bot) : null
  const workspaceIds = useMemo(() => (homeId ? [homeId] : []), [homeId])
  const stop = useMobileBotUsageLimitStop(live ? row.pairedHostId : null, workspaceIds, 60_000)
  const { limitText, previewPaneKey } =
    row.kind === 'bot'
      ? mobileBotRowLimitAndPane(
          stop,
          row.line,
          { dot: row.dot, chatSessionId: row.bot.chatSessionId, chats: row.chats },
          stop?.now ?? 0,
          t,
          intlLocale,
          { asking: row.asking }
        )
      : { limitText: null, previewPaneKey: undefined }
  const said = limitText ?? homeBotPreview(row, t, intlLocale)
  return (
    <MobileBotRowView
      avatar={
        row.kind === 'shared' ? (
          <MobileBotRowAvatar avatar={row.avatar} dot={row.dot} surface={surface} />
        ) : row.kind === 'bot' ? (
          <MobileBotRowAvatar
            avatar={mobileBotAvatarSource(row.bot, row.computerKey)}
            dot={row.dot}
            stopped={limitText !== null}
            surface={surface}
          />
        ) : (
          <>
            <MobileBotFaceStack faces={row.faces} ringColor={surface} />
            <MobileBotRowStatus dot={row.dot} surface={surface} />
          </>
        )
      }
      title={row.title}
      unread={row.unread}
      preview={
        // A shared agent's row names no computer: it runs on its owner's.
        (props.nameComputer || row.offline) && row.kind !== 'shared'
          ? [row.hostLabel, said].filter(Boolean).join(' · ')
          : said
      }
      strong={row.unread || (limitText === null && row.kind === 'bot' && row.asking)}
      age={row.age}
      dimmed={row.offline || (row.kind === 'bot' && row.bot.paused)}
      divider={props.divider}
      onLongPress={() => void toggleHomeBotPin(row.key)}
      onPress={() => props.onOpen(row, previewPaneKey)}
      titleMark={
        pinned || row.kind === 'shared' ? (
          <>
            {row.kind === 'shared' ? (
              <Users size={14} color={colors.textSecondary} accessibilityLabel={row.preview} />
            ) : null}
            {pinned ? <Pin size={14} color={colors.textSecondary} /> : null}
          </>
        ) : null
      }
      titleTrailing={row.needsYou > 0 ? <MobileBotNeedsYouCount count={row.needsYou} /> : null}
    />
  )
}

// Each host refresh rebuilds the row objects, including bots whose data stayed the same.
export const MobileHomeBotRow = memo(HomeBotRowComponent, areStructurallyEqual)

/** Home's bot rows, kept from redrawing while their list is unchanged. */
export const MobileHomeBotRows = memo(function MobileHomeBotRows(props: {
  rows: readonly HomeBotRow[]
  grouped?: boolean
  /** No hairlines, as among the Bots tab's folders. */
  plain?: boolean
  /** Keys of the rows whose line names their computer. */
  nameComputer?: ReadonlySet<string>
  onOpen: (row: HomeBotRow, paneKey?: string) => void
}) {
  return props.rows.map((row, index) => (
    <MobileHomeBotRow
      key={row.key}
      row={row}
      divider={!props.plain && index > 0}
      grouped={props.grouped}
      nameComputer={props.nameComputer?.has(row.key)}
      onOpen={props.onOpen}
    />
  ))
})

function waiting(row: HomeBotRow): number {
  if (row.kind === 'group') {
    return Number(row.dot === 'permission')
  }
  return row.kind === 'bot' && !row.bot.paused ? row.needsYou : 0
}

type ListedFolder = Omit<HomeBotFolder, 'keys' | 'hostLabel'> & {
  rows: HomeBotRow[]
  pinKey: string
  waiting: number
  hostLabel?: string
}
type ListEntry = { key: string; row: HomeBotRow } | { key: string; folder: ListedFolder }

const rowKey = (row: HomeBotRow): string => row.key
const entryKey = (entry: ListEntry): string => entry.key

/** Every computer's bots as one list: loose rows that need you, the desktops' folders, then the rest. */
export function MobileHomeBotList({
  rows,
  listedRows,
  folders,
  query,
  narrowed,
  holdOrder,
  onOpen
}: {
  rows: HomeBots['rows']
  listedRows: HomeBots['rows']
  folders: readonly HomeBotFolder[]
  query: string
  narrowed: boolean
  holdOrder: ListOrderHold
  onOpen: (row: HomeBotRow, paneKey?: string) => void
}) {
  const list = useThemedStyles(homeListStylesSheet)
  const t = useMobileTranslation()
  const { fontScale } = useWindowDimensions()
  const pins = useHomeBotPinKeys()
  const heldRows = useHeldListOrder(listedRows, rowKey, holdOrder)
  const found = useHeldListOrder(rows, rowKey, holdOrder)
  const arranged = useMemo(() => {
    const rank = new Map(pins.map((key, index) => [key, index]))
    const pinned = heldRows.filter((row) => rank.has(row.key))
    pinned.sort((a, b) => pins.indexOf(a.key) - pins.indexOf(b.key))
    const { loose, folders: filed } = arrangeByFolders(
      heldRows.filter((row) => !rank.has(row.key)),
      { folders: [...folders] },
      (row) => row.key
    )
    const hostLabels = new Map(folders.map((folder) => [folder.id, folder.hostLabel]))
    const names = new Map<string, number>()
    for (const { name } of filed) {
      names.set(name, (names.get(name) ?? 0) + 1)
    }
    const needsYou = (row: HomeBotRow) => row.needsYou > 0 || waiting(row) > 0
    const listedFolders = filed
      .map((folder) => ({
        ...folder,
        pinKey: folderPinKey(folder.id),
        waiting: folder.rows.reduce((sum, row) => sum + waiting(row), 0),
        hostLabel: (names.get(folder.name) ?? 0) > 1 ? hostLabels.get(folder.id) : undefined
      }))
      .sort((a, b) => (rank.get(a.pinKey) ?? Infinity) - (rank.get(b.pinKey) ?? Infinity))
    const bot = (row: HomeBotRow) => ({ key: row.key, row })
    return {
      folders: listedFolders,
      entries: [
        ...pinned.map(bot),
        ...loose.filter(needsYou).map(bot),
        ...listedFolders.map((folder) => ({ key: folder.pinKey, folder })),
        ...loose.filter((row) => !needsYou(row)).map(bot)
      ]
    }
  }, [heldRows, folders, pins])
  // A bot that starts or stops waiting mid-scroll changes its part of the list, so the whole order holds.
  const entries = useHeldListOrder<ListEntry>(arranged.entries, entryKey, holdOrder)
  const named = useMemo(() => {
    const keys = sameNameKeys(narrowed ? rows : listedRows)
    if (narrowed && query.trim() !== '') {
      const matches = botSearchTextMatcher(query, new Map())
      // A row its computer's name found says which computer that is.
      for (const { key, title, hostLabel } of rows) {
        if (!matches(title) && matches(hostLabel)) {
          keys.add(key)
        }
      }
    }
    return keys
  }, [narrowed, rows, listedRows, query])
  const [folds, setFolds] = useState<ReadonlyMap<string, boolean>>(() => new Map())
  // Seed once per folder so a refresh cannot change the phone's disclosure state.
  let seeded: Map<string, boolean> | undefined
  for (const folder of arranged.folders) {
    if (!folds.has(folder.id)) {
      seeded ??= new Map(folds)
      seeded.set(folder.id, folder.folded)
    }
  }
  if (seeded) {
    setFolds(seeded)
  }
  if (rows.length === 0) {
    return null
  }
  const plainRows = (members: HomeBots['rows']) => (
    <MobileHomeBotRows rows={members} grouped plain nameComputer={named} onOpen={onOpen} />
  )
  return (
    <View style={[list.group, { marginTop: spacing.sm }]}>
      {narrowed ? (
        plainRows(found)
      ) : (
        <>
          {entries.map((entry) => {
            if ('row' in entry) {
              return (
                <MobileHomeBotRow
                  key={entry.key}
                  row={entry.row}
                  divider={false}
                  grouped
                  nameComputer={named.has(entry.key)}
                  onOpen={onOpen}
                />
              )
            }
            const { folder } = entry
            const folded = folds.get(folder.id) ?? folder.folded
            return (
              <Fragment key={entry.key}>
                <MobileHomeBotFolderRow
                  {...folder}
                  pinned={pins.includes(folder.pinKey)}
                  onLongPress={() => void toggleHomeBotPin(folder.pinKey)}
                  t={t}
                  fontScale={fontScale}
                  folded={folded}
                  onToggle={() => setFolds((prev) => new Map(prev).set(folder.id, !folded))}
                />
                {folded ? null : (
                  <View style={{ paddingLeft: spacing.md }}>{plainRows(folder.rows)}</View>
                )}
              </Fragment>
            )
          })}
        </>
      )}
    </View>
  )
}
