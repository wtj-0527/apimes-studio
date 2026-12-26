import { FlatList, Text, View } from 'react-native'
import { ListRow } from '../components/list/ListRow'
import { DisclosureChevron } from '../components/list/DisclosureChevron'
import { MobileSearchField } from '../components/controls/MobileSearchField'
import { MobileRepoIcon } from '../components/icons/MobileRepoIcon'
import { BotFace, BOT_LANE } from '../bots/avatars/BotFace'
import { MobileBotAvatar } from '../bots/avatars/MobileBotAvatar'
import { mobileBotAvatarSource } from '../bots/host-bot-row-facts'
import { Monitor, Check, MessageSquare, Plus, ChevronRight } from '../components/icons/app-icons'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { useMobileColors } from '../theme/use-mobile-color-scheme'
import { spacing, type } from '../theme/mobile-theme'
import { selectionKey, isWorker } from './share-directory'
import type { ShareTarget } from './share-targets'
import type { ShareHost } from './share-status'

type Props = {
  onInteract: () => void
  targets: ShareTarget[]
  hosts: ShareHost[]
  selected?: ShareTarget
  invalid: boolean
  pick: (id: string) => void
  query: string
  search: (text: string) => void
  expanded: string[]
  toggle: (key: string) => void
  online: (id: string) => boolean | undefined
  loading: boolean
}
type Row = {
  key: string
  title: string
  host?: ShareHost
  target?: ShareTarget
  fold?: string
  nested?: boolean
}
export function SharePicker({
  onInteract,
  targets,
  hosts,
  selected,
  invalid,
  pick,
  query,
  search,
  expanded,
  toggle,
  online,
  loading
}: Props) {
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const term = query.trim().toLowerCase()
  const small = { ...type.footnote, color: colors.textSecondary }
  const fresh = t('incomingShare.newChat', 'New chat')
  const worker = t('incomingShare.worker', 'Worker chat')
  const title = (item: ShareTarget) => (item.fresh ? fresh : item.title)
  const rows: Row[] = []
  const matches = (item: ShareTarget) =>
    term
      ? [
          item.computer,
          item.bot?.name,
          item.repo,
          item.workspaceName,
          title(item),
          isWorker(item) && worker,
          item.workerOf
        ]
          .join(' ')
          .toLowerCase()
          .includes(term)
      : !isWorker(item)
  for (const host of hosts) {
    const items = targets.filter((r) => r.hostId === host.id)
    const bots = items.filter((r) => r.bot && matches(r))
    const projects = items.filter((r) => !r.bot)
    if (term && !bots.length && !projects.some(matches)) {
      continue
    }
    rows.push({ key: `pc${host.id}`, title: host.name, host })
    const leaf = (target: ShareTarget, nested = false) =>
      rows.push({ key: selectionKey(target), title: title(target), target, nested })
    if (!term || bots.length) {
      rows.push({ key: `bots${host.id}`, title: t('bots.groups.items.filterBot', 'Bot') })
      for (const item of bots) {
        if (item.home) {
          leaf(item)
        }
      }
      const extra = bots.filter((r) => !r.home)
      const more = `more${host.id}`
      if (extra.length && !term) {
        rows.push({ key: more, title: t('incomingShare.more', 'More chats'), fold: more })
      }
      if (term || expanded.includes(more)) {
        for (const item of extra) {
          leaf(item, true)
        }
      }
    }
    if (!term || projects.some(matches)) {
      rows.push({ key: `projects${host.id}`, title: t('incomingShare.projects', 'Projects') })
    }
    for (const id of new Set(projects.map((r) => r.projectKey))) {
      if (!id) {
        continue
      }
      const group = projects.filter((r) => r.projectKey === id)
      const entry = group.find((r) => r.fresh) ?? group[0]
      const children = group.filter(matches)
      if (!entry || (term && !children.length)) {
        continue
      }
      rows.push({ key: id, title: entry.repo ?? entry.title, target: entry, fold: id })
      if (term || expanded.includes(id)) {
        for (const item of children) {
          leaf(item, true)
        }
      }
    }
  }
  const line = { flexDirection: 'row', alignItems: 'center', gap: spacing.sm } as const
  return (
    <>
      <MobileSearchField
        onFocus={onInteract}
        value={query}
        onChangeText={search}
        onClear={() => search('')}
        placeholder={t('incomingShare.search', 'Search bots, projects, chats or computers')}
      />
      <FlatList
        onTouchStart={onInteract}
        style={{ flex: 1 }}
        keyboardShouldPersistTaps="handled"
        data={rows}
        renderItem={({ item }) => {
          const { target, fold, host } = item
          if (host) {
            const state = online(host.id)
            return (
              <View style={[line, { paddingVertical: spacing.sm }]}>
                <Monitor size={16} color={colors.textSecondary} />
                <Text numberOfLines={1} style={[small, { flex: 1 }]}>
                  {item.title}
                </Text>
                <Text style={small}>
                  {state === undefined
                    ? t('session.contentState.connecting', 'Connecting…')
                    : state
                      ? t('incomingShare.online', 'Online')
                      : t('incomingShare.offline', 'Offline')}
                </Text>
              </View>
            )
          }
          if (!target && !fold) {
            return (
              <Text
                style={{
                  ...type.sectionHeader,
                  color: colors.textSecondary,
                  paddingVertical: spacing.sm
                }}
              >
                {item.title}
              </Text>
            )
          }
          const bot = target?.bot
          const Icon = target?.fresh ? Plus : MessageSquare
          const subtitle =
            target && !fold && !target.home && !target.fresh
              ? [
                  isWorker(target) && worker,
                  bot?.name ?? target.workspaceName,
                  target.closed && t('incomingShare.closed', 'Closed')
                ]
                  .filter(Boolean)
                  .join(' · ')
              : undefined
          return (
            <View style={item.nested ? { paddingLeft: spacing.xl } : undefined}>
              <ListRow
                title={item.title}
                subtitle={subtitle || undefined}
                subtitleLines={1}
                leading={
                  bot && target.home ? (
                    <BotFace size="row" state="idle">
                      {(size) => (
                        <MobileBotAvatar
                          avatar={mobileBotAvatarSource(bot, target.computerKey)}
                          size={size}
                          circular
                        />
                      )}
                    </BotFace>
                  ) : (
                    <View style={{ width: BOT_LANE, alignItems: 'center' }}>
                      {fold && target ? (
                        <MobileRepoIcon repoIcon={target.icon} size={22} />
                      ) : (
                        <Icon size={18} color={colors.textSecondary} />
                      )}
                    </View>
                  )
                }
                accessory={
                  fold ? (
                    <DisclosureChevron
                      expanded={!!term || expanded.includes(fold)}
                      collapsedDeg={0}
                      expandedDeg={90}
                    >
                      <ChevronRight size={18} color={colors.textSecondary} />
                    </DisclosureChevron>
                  ) : undefined
                }
                selected={fold ? undefined : target === selected}
                disabled={!fold && target?.unavailable}
                onPress={() => (fold ? toggle(fold) : pick(item.key))}
              />
            </View>
          )
        }}
      />
      {loading ? <Text style={small}>{t('common.loading', 'Loading…')}</Text> : null}
      {selected ? (
        <View style={line}>
          <Check size={16} color={colors.textPrimary} />
          <Text numberOfLines={1} ellipsizeMode="middle" style={[small, { flex: 1 }]}>
            {[
              selected.computer,
              selected.home ? undefined : (selected.bot?.name ?? selected.repo),
              title(selected)
            ]
              .filter(Boolean)
              .join(' · ')}
          </Text>
        </View>
      ) : invalid ? (
        <Text style={small}>{t('incomingShare.reselect', 'Chat changed. Choose again.')}</Text>
      ) : null}
    </>
  )
}
