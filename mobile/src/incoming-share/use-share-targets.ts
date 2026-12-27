import { botOwnChatTree } from '../../../src/shared/bots/chat-tree/bot-chat-tree'
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { useQueries, type QueryObserverResult } from '@tanstack/react-query'
import { useRpcClientContext } from '../transport/connection/client-context'
import { readRuntimeStatusProbe } from '../transport/connection/runtime-status-probe'
import { useAllHostClients } from '../transport/connection/use-all-host-clients'
import { useHomeWorktreeInfo } from '../home/use-home-wsl-agents'
import { homeBotsQuery, type HomeComputerBots } from '../home/bots/home-bots-query'
import {
  bestHomeRoutes,
  foldComputerRead,
  keptComputerEntries,
  type HomeComputerEntry
} from '../home/bots/home-computer-record'
import {
  hydrateKeptHomeComputers,
  keptHomeComputers,
  subscribeKeptHomeComputers
} from '../home/bots/kept-home-computers'
import { mergeDirectory, projectsFor } from './share-directory'
import { useShareHistory } from './use-share-history'
import {
  hostRepoCatalogQuery,
  type HostRepoCatalog,
  HOST_LIST_TARGET,
  NO_HOST_LIST_INPUT
} from '../host-screen/catalog/host-list-queries'
import { hostObserverOptions } from '../query/host-query'
import { hostConnectionEpoch } from '../query/host-status-query'
import { botChatTreeRead } from '../bots/chat-tree/use-phone-bot-chat-tree'
import { botPlaceClient } from '../bots/chats/use-open-bot-home'
import { readHostMethodReply } from '../host-screen/sidebar-feed/host-sidebar-feed-operations'
import { shareSupport, watchShareSupport, type ShareHost } from './share-status'
import { botKey, shareTargets, type BotChat } from './share-targets'
import type { Target } from './model'

const combine = (results: QueryObserverResult<HomeComputerBots>[]) => results.map((r) => r.data)
type Clients = ReturnType<typeof useAllHostClients>

function useBotChats(entries: HomeComputerEntry[], clients: Clients) {
  const [trees, setTrees] = useState<ReadonlyMap<string, BotChat[]>>(new Map())
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    const jobs = entries.flatMap((entry) => {
      const paired = clients.find((c) => c.hostId === entry.pairedHostId && c.state === 'connected')
      if (
        !paired ||
        entry.mode !== 'live' ||
        entry.answer.kind !== 'bots' ||
        !entry.answer.enabled
      ) {
        return []
      }
      const client = botPlaceClient(paired.client, entry)
      const epoch = hostConnectionEpoch(client)
      return entry.answer.bots.map((bot) => async () => {
        const reply = await botChatTreeRead.request(client, { botId: bot.id }, { signal })
        if (signal.aborted || epoch !== hostConnectionEpoch(client)) {
          return
        }
        const answer = readHostMethodReply(reply, botChatTreeRead.interpret)
        if (answer.kind !== 'answered') {
          return
        }
        const chats = botOwnChatTree(answer.value).chats.flatMap((chat) =>
          chat.run || chat.homeOf || chat.origin === 'automation'
            ? []
            : [
                {
                  sessionId: chat.liveSessionId ?? chat.chatId,
                  title: chat.title,
                  closed: !!chat.closed,
                  used: chat.lastActiveAt,
                  home: chat.origin === 'home' && !chat.closed,
                  workers: [...chat.running, ...chat.finished].flatMap((w) =>
                    w.paneKey && !w.run ? [{ paneKey: w.paneKey, hostId: w.hostId }] : []
                  )
                }
              ]
        )
        setTrees((prev) => new Map(prev).set(botKey(entry.key, bot.id), chats))
      })
    })
    const queue = jobs.values()
    async function load() {
      for (const job of queue) {
        if (signal.aborted) {
          return
        }
        await job().catch(() => undefined)
      }
    }
    for (let i = 0; i < Math.min(3, jobs.length); i++) {
      void load()
    }
    return () => controller.abort()
  }, [entries, clients])
  return trees
}

const catalogs = (results: QueryObserverResult<HostRepoCatalog>[]) =>
  results.map((r) => r.data?.catalog)
export function useShareTargets(
  hosts: ShareHost[],
  recent: Target[],
  requested: readonly string[],
  background = false
) {
  const ids = useMemo(() => hosts.map((h) => h.id), [hosts])
  const clients = useAllHostClients(ids, background ? { autoConnectHostIds: [] } : undefined)
  const ctx = useRpcClientContext()
  const [probe, setProbe] = useState<{ clients: Clients; results: ReadonlyMap<string, boolean> }>()
  useEffect(
    () => watchShareSupport(clients, (results) => setProbe({ clients, results })),
    [clients]
  )
  const support = shareSupport(hosts, probe?.clients === clients ? probe.results : new Map())
  const states = useMemo(
    () =>
      Object.fromEntries(
        ids.map((id) => [
          id,
          clients.find((c) => c.hostId === id)?.state ?? ctx.getKnownState(id) ?? 'connecting'
        ])
      ),
    [ids, clients, ctx]
  )
  const home = useMemo(
    () =>
      ids.map((hostId) => ({
        hostId,
        client: clients.find((c) => c.hostId === hostId && c.state === 'connected')?.client ?? null
      })),
    [ids, clients]
  )
  const isLive = useCallback(
    (id: string, at: number) =>
      at >= (home.find((h) => h.hostId === id)?.client?.getLastConnectedAt() ?? Infinity),
    [home]
  )
  const info = useHomeWorktreeInfo(home, isLive, true, states)
  const records = useSyncExternalStore(subscribeKeptHomeComputers, keptHomeComputers)
  useEffect(() => hydrateKeptHomeComputers(ids), [ids, records])
  const reads = useQueries({
    queries: home.map((h) =>
      hostObserverOptions(homeBotsQuery, h.client, h.hostId, HOST_LIST_TARGET, NO_HOST_LIST_INPUT)
    ),
    combine
  })
  const entries = useMemo(
    () =>
      bestHomeRoutes(
        home.flatMap(({ hostId, client }, index) => {
          const kept = records.get(hostId)?.kept
          const read = reads[index]
          if (client && read?.epoch === hostConnectionEpoch(client)) {
            return foldComputerRead(hostId, kept ?? undefined, read).entries
          }
          const mode: HomeComputerEntry['mode'] = client ? 'pending' : 'offline'
          if (kept) {
            return keptComputerEntries(kept, mode)
          }
          return read
            ? foldComputerRead(hostId, undefined, read).entries.map((entry) => ({ ...entry, mode }))
            : []
        })
      ),
    [home, records, reads]
  )
  const trees = useBotChats(entries, clients)
  const base = useMemo(
    () => hosts.flatMap((host) => shareTargets(host, entries, info[host.id], recent, trees)),
    [hosts, entries, info, recent, trees]
  )
  const repos = useQueries({
    queries: home.map((h) =>
      hostObserverOptions(
        hostRepoCatalogQuery,
        h.client,
        h.hostId,
        HOST_LIST_TARGET,
        NO_HOST_LIST_INPUT
      )
    ),
    combine: catalogs
  })
  const projects = useMemo(
    () => hosts.flatMap((h, i) => projectsFor(h, info[h.id], repos[i] ?? [], base)),
    [hosts, info, repos, base]
  )
  const history = useShareHistory(projects, home, requested, background)
  const targets = mergeDirectory(
    base,
    projects,
    history.map(
      (r, i) =>
        r.data ??
        (r.isError || states[projects[i].entry.hostId] !== 'connected'
          ? { modern: false, chats: [] }
          : undefined)
    )
  )
  const versionOf = (id: string) => {
    const client = home.find((h) => h.hostId === id)?.client
    return client ? readRuntimeStatusProbe(client)?.appVersion : undefined
  }
  return {
    clients,
    targets,
    loading: history.some((r) => r.isFetching),
    support,
    states,
    versionOf
  }
}
