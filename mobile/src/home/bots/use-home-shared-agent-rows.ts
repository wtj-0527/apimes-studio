import { sharedAgentIdentity } from '../../bots/shared-agents/shared-agent-identity'
import { useAppActive } from '../../hooks/use-now'
import { readTree } from '../../bots/chat-tree/use-phone-bot-chat-tree'
import { watchSharedChatTree } from '../../bots/chat-tree/watch-shared-chat-tree'
import { sharedHomeChats, type SharedHomeChat } from './shared-home-chats'
import { areStructurallyEqual } from '../../worktree/catalog/structural-equality'
import { hostConnectionEpoch } from '../../query/host-status-query'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  toRuntimeExecutionHostId,
  type ExecutionHostId
} from '../../../../src/shared/execution-host/execution-host'
import type { SharedBotHostView } from '../../../../src/shared/bots/shared-with-me/shared-bot-hosts'
import { followSharedAgents, sharedAgentClient, watchSharedAgents } from './home-shared-agents'
import { hostBotsKey } from '../../bots/core/host-bots-read'
import {
  sharedAgentClient as scopeShare,
  readSharedAgentBot,
  sharedAgentAvatar
} from '../../bots/shared-agents/shared-agent-bot-read'
import type { PhoneBot } from '../../bots/core/host-bots-operations'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import type { Translate } from '../../i18n/mobile-i18n'
import type { ConnectionState } from '../../transport/connection/connection-state'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import type { HomeRowBase } from './home-bot-row-views'
import type { BotRowStatus } from '../../../../src/shared/bots/sidebar/bot-row-status'
import type { MobileBotAvatarSource } from '../../bots/host-bot-row-facts'
import { shownOwnerName } from '../../../../src/shared/bots/sharing/shared-person-name'

export type HomeSharedAgentRow = HomeRowBase & {
  /** An agent shared with the computer's account, reached over this phone's own link. */
  kind: 'shared'
  environmentId: string
  avatar: MobileBotAvatarSource
  chats?: readonly SharedHomeChat[]
  hostFingerprint?: string
  botId: string
  identity: string
  dot: BotRowStatus | null
}

type Host = { hostId: string; client: RpcClient | null }

/** The row of one shared agent: its host's read of it where there is one. */
export function homeSharedAgentRow(
  pairedHostId: string,
  view: SharedBotHostView,
  bot: PhoneBot | undefined,
  t: Translate,
  chats: readonly SharedHomeChat[] = []
): HomeSharedAgentRow {
  const executionHost: ExecutionHostId = toRuntimeExecutionHostId(view.environmentId)
  const offline = view.link !== 'live'
  const ownerName = shownOwnerName(view.ownerName, t)
  const needsYou = chats.filter((chat) => chat.live === 'needs-you').length
  const working = chats.some((chat) => chat.live === 'replying')
  return {
    botId: view.botId,
    hostFingerprint: view.hostFingerprint,
    chats,
    kind: 'shared',
    key: `shared:${pairedHostId}:${view.environmentId}`,
    identity: sharedAgentIdentity(pairedHostId, view),
    // Its owner's computer, named by its owner: grouped apart from this account's own computers.
    placeKey: `shared:${view.environmentId}`,
    computerKey: hostBotsKey(pairedHostId, executionHost),
    pairedHostId,
    executionHost,
    environmentId: view.environmentId,
    hostLabel: ownerName,
    title: bot?.name ?? view.botName,
    preview: t('bots.share.sharedBy', 'Shared by {{name}}', { name: ownerName }),
    age: null,
    unread: false,
    needsYou,
    activityAt: chats.reduce((at, chat) => Math.max(at, chat.lastActiveAt), 0),
    avatar: sharedAgentAvatar(pairedHostId, view, bot),
    dot: offline ? 'inactive' : needsYou ? 'permission' : working ? 'working' : null,
    ...(offline ? { offline: true as const } : {})
  }
}

export function useHomeSharedAgentRows(
  hosts: readonly Host[],
  hostStates: Readonly<Record<string, ConnectionState>>,
  /** When Home's bots read of each computer last landed. */
  botsReadAt: Readonly<Record<string, number | undefined>>,
  subscribed: boolean
): readonly HomeSharedAgentRow[] {
  const connected = useMemo(
    () =>
      hosts.flatMap((host) =>
        host.client && hostStates[host.hostId] === 'connected'
          ? [{ hostId: host.hostId, client: host.client }]
          : []
      ),
    [hosts, hostStates]
  )
  // Each connect and bots read is when the computer's shares (and this phone's keys to them) are
  // followed; a state change elsewhere follows none again.
  const synced = useRef(new Map<string, string>())
  useEffect(() => {
    for (const host of connected) {
      const at = `${hostConnectionEpoch(host.client)}\n${botsReadAt[host.hostId] ?? ''}`
      if (synced.current.get(host.hostId) !== at) {
        synced.current.set(host.hostId, at)
        followSharedAgents(host.hostId, host.client)
      }
    }
  }, [connected, botsReadAt])
  const [views, setViews] = useState<ReadonlyMap<string, SharedBotHostView[]>>(new Map())
  const hostIds = useMemo(() => hosts.map((host) => host.hostId).join('\n'), [hosts])
  useEffect(() => {
    const ids = hostIds.split('\n').filter(Boolean)
    setViews((old) => new Map([...old].filter(([id]) => ids.includes(id))))
    const stop = watchComputers(ids, (hostId, next) =>
      setViews((shown) => new Map(shown).set(hostId, next))
    )
    return () => stop()
  }, [hostIds])
  const active = useAppActive()
  const records = useSharedAgentBots(hosts, views, subscribed && active)
  const t = useMobileTranslation()
  return useMemo(
    () =>
      hosts.flatMap(({ hostId, client }) =>
        (views.get(hostId) ?? []).map((view) => {
          const snapshot = records.get(sharedAgentIdentity(hostId, view))
          const current = snapshot?.client === client ? snapshot : undefined
          return homeSharedAgentRow(
            hostId,
            view,
            current?.bot,
            t,
            view.link === 'live' ? current?.chats : undefined
          )
        })
      ),
    [hosts, views, records, t]
  )
}

/** Follows each computer's shared agents; the returned function stops them all. */
function watchComputers(
  hostIds: readonly string[],
  onViews: (hostId: string, views: SharedBotHostView[]) => void
): () => void {
  const stops = hostIds.map((hostId) => watchSharedAgents(hostId, (next) => onViews(hostId, next)))
  return () => {
    for (const stop of stops) {
      stop()
    }
  }
}

type Snapshot = { client: RpcClient; bot?: PhoneBot; chats?: readonly SharedHomeChat[] }

function useSharedAgentBots(
  hosts: readonly Host[],
  views: ReadonlyMap<string, SharedBotHostView[]>,
  active: boolean
) {
  const [records, setRecords] = useState<ReadonlyMap<string, Snapshot>>(new Map())
  const watchers = useRef(new Map<string, { client: RpcClient; stop: () => void }>())
  useEffect(
    () => () => {
      for (const watcher of watchers.current.values()) {
        watcher.stop()
      }
      watchers.current.clear()
    },
    []
  )
  useEffect(() => {
    const live = hosts.flatMap(({ hostId, client }) =>
      client
        ? (views.get(hostId) ?? [])
            .filter((view) => view.link === 'live')
            .map((view) => ({ hostId, client, view, key: sharedAgentIdentity(hostId, view) }))
        : []
    )
    const clients = new Map(live.map(({ key, client }) => [key, client]))
    for (const [key, watcher] of watchers.current) {
      if (!active || clients.get(key) !== watcher.client) {
        watcher.stop()
        watchers.current.delete(key)
      }
    }
    setRecords((previous) => {
      const kept = new Map<string, Snapshot>()
      for (const { key, client } of live) {
        const before = previous.get(key)
        if (before?.client === client) {
          kept.set(key, before)
        }
      }
      return kept.size === previous.size ? previous : kept
    })
    if (!active) {
      return
    }
    for (const { hostId, client, view, key } of live) {
      if (watchers.current.has(key)) {
        continue
      }
      let current = true
      const routed = sharedAgentClient(hostId, client)
      const update = (patch: Partial<Snapshot>) => {
        if (!current) {
          return
        }
        setRecords((previous) => {
          const before = previous.get(key)
          const next = { ...before, client, ...patch }
          return before?.client === client &&
            before.bot === next.bot &&
            areStructurallyEqual(before.chats, next.chats)
            ? previous
            : new Map(previous).set(key, next)
        })
      }
      void readSharedAgentBot(routed, hostId, view)
        .then((bot) => update({ bot }))
        .catch(() => {})
      const scoped = scopeShare(routed, view.environmentId)
      const stop = watchSharedChatTree(
        scoped,
        () => readTree(scoped, view.botId),
        (answer) => {
          update({
            chats:
              answer.kind === 'answered' ? sharedHomeChats(answer.value.chats, view.accountId) : []
          })
        }
      )
      watchers.current.set(key, {
        client,
        stop: () => {
          current = false
          stop()
        }
      })
    }
  }, [hosts, views, active])
  return records
}
