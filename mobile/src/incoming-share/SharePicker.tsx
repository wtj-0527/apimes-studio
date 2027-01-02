import { MobileSessionTabMark } from '../session/tabs/MobileSessionTabMark'
import { SidebarRowMark, SIDEBAR_MARK_SIZE } from '../session/tabs/MobileSessionSidebarRow'
import { useEffect, useMemo, useState } from 'react'
import { branchHints } from './share-snapshot'
import { markLifetime } from './share-bot-chats'
import { FlatList, Pressable, Text, View, useWindowDimensions } from 'react-native'
import { ListRow } from '../components/list/ListRow'
import { DisclosureChevron } from '../components/list/DisclosureChevron'
import { MobileSearchField } from '../components/controls/MobileSearchField'
import { MobileRepoIcon } from '../components/icons/MobileRepoIcon'
import { BotFace, BOT_LANE } from '../bots/avatars/BotFace'
import { MobileBotAvatar } from '../bots/avatars/MobileBotAvatar'
import { mobileBotAvatarSource } from '../bots/host-bot-row-facts'
import { Monitor, MessageSquare, Plus, ChevronRight } from '../components/icons/app-icons'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { useMobileColors } from '../theme/use-mobile-color-scheme'
import { spacing, type } from '../theme/mobile-theme'
import { selectionKey, isWorker, shareBotGroup } from './share-directory'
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
  retryTrees: () => void
  loading: boolean
}
type Row = {
  key: string
  hint?: string
  title: string
  host?: ShareHost
  target?: ShareTarget
  fold?: string
  nested?: boolean
  disclosure?: { count: number; open: boolean }
}
const line = { flexDirection: 'row', alignItems: 'center', gap: spacing.sm } as const

export function SharePicker({
  retryTrees,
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
  const { width, fontScale } = useWindowDimensions()
  const narrow = width / fontScale < 360
  const homeTitle = t('bots.chats.home', 'Home Chat')
  const [now, tick] = useState(Date.now)
  useEffect(() => {
    let expiry = Infinity
    for (const row of targets) {
      if (row.dotState && row.observed && row.observed + markLifetime > now) {
        expiry = Math.min(expiry, row.observed + markLifetime)
      }
    }
    if (!Number.isFinite(expiry)) {
      return
    }
    const timer = setTimeout(() => tick(Date.now()), Math.max(0, expiry - Date.now()))
    return () => clearTimeout(timer)
  }, [targets, now])
  const term = query.trim().toLowerCase()
  const small = { ...type.footnote, color: colors.textSecondary }
  const fresh = t('incomingShare.newChat', 'New chat')
  const worker = t('incomingShare.worker', 'Worker chat')
  const title = (item: ShareTarget) => (item.fresh ? fresh : item.title)
  const hints = useMemo(() => branchHints(targets), [targets])
  const rows: Row[] = []
  const matches = (item: ShareTarget) =>
    term
      ? [
          item.computer,
          item.serverLabel,
          item.bot?.name,
          item.home ? homeTitle : undefined,
          item.repo,
          item.workspaceName,
          title(item),
          hints.get(item),
          isWorker(item) && worker,
          item.workerOf
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase()
          .includes(term)
      : !isWorker(item)
  for (const host of hosts) {
    const items = targets.filter((r) => r.hostId === host.id)
    const bots = items.filter((r) => r.bot && matches(r))
    const groups = new Map<string, ShareTarget[]>()
    for (const child of bots) {
      const group = shareBotGroup(child)
      if (!group || child.home) {
        continue
      }
      const children = groups.get(group) ?? []
      children.push(child)
      groups.set(group, children)
    }
    const projects = items.filter((r) => !r.bot)
    if (term && !bots.length && !projects.some(matches)) {
      continue
    }
    rows.push({ key: `pc${host.id}`, title: host.name, host })
    const leaf = (target: ShareTarget, nested = false) =>
      rows.push({
        key: selectionKey(target),
        title: title(target),
        hint: hints.get(target),
        target,
        nested
      })
    if (!term || bots.length) {
      rows.push({ key: `bots${host.id}`, title: t('bots.groups.items.filterBot', 'Bot') })
      for (const main of items) {
        if (!main.bot || !main.home) {
          continue
        }
        const children = groups.get(shareBotGroup(main) ?? '') ?? []
        if (!matches(main) && !children.length) {
          continue
        }
        const key = selectionKey(main)
        const open = !!term || expanded.includes(key)
        rows.push({
          key,
          title: main.title,
          target: main,
          disclosure: { open, count: children.length }
        })
        if (open) {
          rows.push({ key: `home${key}`, target: main, title: homeTitle, nested: true })
          for (const child of children) {
            leaf(child, true)
          }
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

  return (
    <>
      <MobileSearchField
        onFocus={onInteract}
        value={query}
        onChangeText={search}
        onClear={() => search('')}
        placeholder={t('incomingShare.search', 'Bot, project, chat or computer')}
      />
      <FlatList
        onTouchStart={onInteract}
        style={{ flex: 1 }}
        keyboardShouldPersistTaps="handled"
        data={rows}
        renderItem={({ item }) => {
          return (
            <SharePickerRow
              item={item}
              now={now}
              narrow={narrow}
              term={term}
              worker={worker}
              online={online}
              selected={selected}
              expanded={expanded}
              pick={pick}
              toggle={toggle}
              retryTrees={retryTrees}
            />
          )
        }}
      />
      {loading ? <Text style={small}>{t('common.loading', 'Loading…')}</Text> : null}
      {selected ? (
        <View style={line}>
          {hints.has(selected) ? <Text style={small}>{hints.get(selected)}</Text> : null}
          <Text numberOfLines={3} style={[small, { flex: 1 }]}>
            {selectionPath(hosts, selected, selected.home ? homeTitle : title(selected))}
          </Text>
        </View>
      ) : invalid ? (
        <Text style={small}>{t('incomingShare.reselect', 'Chat changed. Choose again.')}</Text>
      ) : null}
    </>
  )
}

function selectionPath(hosts: ShareHost[], selected: ShareTarget, title: string) {
  return [
    hosts.find((h) => h.id === selected.hostId)?.name ?? selected.computer,
    selected.serverLabel,
    selected.bot?.name ?? selected.repo,
    title
  ]
    .filter(Boolean)
    .join(' · ')
}

function SharePickerRow({
  item,
  now,
  narrow,
  term,
  worker,
  online,
  selected,
  expanded,
  pick,
  toggle,
  retryTrees
}: Pick<Props, 'online' | 'selected' | 'expanded' | 'pick' | 'toggle' | 'retryTrees'> & {
  item: Row
  now: number
  narrow: boolean
  term: string
  worker: string
}) {
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const small = { ...type.footnote, color: colors.textSecondary }
  const { target, fold, host, disclosure } = item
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
  if (!target) {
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
  const stacked = disclosure && target.treeState === 'failed'
  const bot = target.bot
  const Icon = target.fresh ? Plus : MessageSquare
  const subtitle =
    !fold && !target.home && !target.fresh
      ? [
          item.hint,
          isWorker(target) && worker,
          !bot && target.workspaceName,
          target.closed && t('incomingShare.closed', 'Closed')
        ]
          .filter(Boolean)
          .join(' · ')
      : undefined
  return (
    <View
      style={{
        paddingLeft: item.nested ? spacing.xl : 0,
        marginHorizontal: narrow ? -spacing.sm : 0,
        flexDirection: stacked ? 'column' : 'row',
        alignItems: stacked ? 'stretch' : 'center'
      }}
    >
      <View style={{ flex: stacked ? undefined : 1, minWidth: 0 }}>
        <ListRow
          title={item.title}
          compactText={narrow && !!disclosure}
          wrapTitle
          titleLines={item.nested ? 3 : 2}
          subtitle={disclosure ? target.serverLabel : subtitle || undefined}
          subtitleLines={1}
          leading={
            bot && item.nested ? (
              <View style={{ width: BOT_LANE, alignItems: 'center' }}>
                <SidebarRowMark
                  state={
                    target.observed && now - target.observed < markLifetime
                      ? target.dotState
                      : undefined
                  }
                  mark={
                    <MobileSessionTabMark
                      size={SIDEBAR_MARK_SIZE - 2}
                      row={{
                        botAvatar: target.home
                          ? mobileBotAvatarSource(bot, target.computerKey)
                          : undefined,
                        agentId: target.agentType ?? null,
                        tab: { type: 'agent-session' }
                      }}
                    />
                  }
                />
              </View>
            ) : bot && target.home ? (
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
                {fold ? (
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
          selected={fold || disclosure?.open ? undefined : target === selected}
          disabled={!fold && target.unavailable}
          onPress={() => (fold ? toggle(fold) : pick(selectionKey(target)))}
        />
      </View>
      {disclosure ? (
        <BotDisclosure
          disclosure={disclosure}
          rowKey={item.key}
          target={target}
          term={term}
          toggle={toggle}
          retryTrees={retryTrees}
        />
      ) : null}
    </View>
  )
}

function BotDisclosure({
  target,
  disclosure,
  rowKey,
  term,
  toggle,
  retryTrees
}: Pick<Props, 'toggle' | 'retryTrees'> & {
  target: ShareTarget
  disclosure: NonNullable<Row['disclosure']>
  rowKey: string
  term: string
}) {
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const small = { ...type.footnote, color: colors.textSecondary }
  const retry = target.treeState === 'failed'
  const pending = target.treeState === 'loading'
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[
        target.title,
        retry
          ? t('incomingShare.retryBranches', 'Chats failed · Retry')
          : t('incomingShare.more', 'More chats'),
        retry ? undefined : disclosure.count
      ]
        .filter((v) => v !== undefined)
        .join(', ')}
      accessibilityState={{ expanded: disclosure.open, disabled: !!term && !retry }}
      disabled={!!term && !retry}
      style={[
        line,
        {
          minHeight: 44,
          minWidth: 44,
          maxWidth: retry ? '100%' : '42%',
          justifyContent: 'flex-end',
          paddingRight: spacing.sm
        }
      ]}
      onPress={() => {
        if (retry) {
          retryTrees()
        }
        if (!retry || !disclosure.open) {
          toggle(rowKey)
        }
      }}
    >
      <Text style={[small, { flexShrink: 1 }]}>
        {retry
          ? t('incomingShare.retryBranches', 'Chats failed · Retry')
          : pending
            ? t('common.loading', 'Loading…')
            : target.offline
              ? t('incomingShare.offline', 'Offline')
              : t('incomingShare.branches', 'Branches: {{count}}', {
                  count: disclosure.count
                })}
      </Text>
      {!retry ? (
        <DisclosureChevron expanded={disclosure.open} collapsedDeg={0} expandedDeg={90}>
          <ChevronRight size={18} color={colors.textSecondary} />
        </DisclosureChevron>
      ) : null}
    </Pressable>
  )
}
