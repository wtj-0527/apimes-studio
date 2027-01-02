// What a shared agent's page and its chats read: the agent as this phone reaches it, the client to
// its host, and its row as that host lists it, read again each time the phone's link comes up.
import { useEffect, useMemo, useState } from 'react'
import type { SharedBotHostView } from '../../../../src/shared/bots/shared-with-me/shared-bot-hosts'
import { useHostClient } from '../../transport/connection/host-client-hooks'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import type { PhoneBot } from '../core/host-bots-operations'
import { readSharedAgentBot, sharedAgentClient } from './shared-agent-bot-read'
import { sharedAgentIdentity } from './shared-agent-identity'
import { useSharedAgentViews } from './use-shared-agent-views'
import { readHostStatusReply } from '../../query/host-status-query'
import { readProbedHostCapabilities } from '../../transport/connection/host-status-probe-operations'

export type SharedAgentPage =
  | { kind: 'loading' }
  /** No longer shared with this account: the last view of it, if the page had one. */
  | { kind: 'removed'; last: SharedBotHostView | null; bot: PhoneBot | undefined }
  | {
      kind: 'agent'
      view: SharedBotHostView
      client: RpcClient | null
      bot: PhoneBot | undefined
      /** The host's capabilities, from its last read; null before one. */
      capabilities: readonly string[] | null
      live: boolean
    }

export function useSharedAgentPage(hostId: string, environmentId: string): SharedAgentPage {
  const views = useSharedAgentViews(hostId)
  const view = views?.find((entry) => entry.environmentId === environmentId)
  const [last, setLast] = useState<SharedBotHostView | null>(null)
  useEffect(() => {
    if (view) {
      setLast(view)
    }
  }, [view])
  const { client: paired } = useHostClient(hostId)
  const client = useMemo(
    () => (paired ? sharedAgentClient(paired, environmentId) : null),
    [paired, environmentId]
  )
  const live = view?.link === 'live'
  const identity = view ? sharedAgentIdentity(hostId, view) : null
  const [details, setDetails] = useState<{
    identity: string
    bot?: PhoneBot
    capabilities?: readonly string[]
  }>()
  const bot = details?.identity === identity ? details?.bot : undefined
  const capabilities = details?.identity === identity ? (details?.capabilities ?? null) : null
  // On open (while away the phone answers from the host's last answers), and each time the link comes up.
  useEffect(() => {
    if (!paired || !view || !identity) {
      return
    }
    let current = true
    const update = (patch: { bot?: PhoneBot; capabilities?: readonly string[] }) => {
      if (current) {
        setDetails((old) => ({ ...(old?.identity === identity ? old : { identity }), ...patch }))
      }
    }
    void readSharedAgentBot(paired, hostId, view)
      .then((read) => read && update({ bot: read }))
      .catch(() => {})
    void readHostStatusReply(sharedAgentClient(paired, environmentId))
      .then((reply) => readProbedHostCapabilities(reply))
      .then((read) => read && update({ capabilities: read }))
      .catch(() => {})
    return () => {
      current = false
    }
  }, [identity, live, paired, hostId, environmentId])
  if (views === null) {
    return { kind: 'loading' }
  }
  // Gone from the computer's shares: its owner stopped sharing it (or this account left).
  if (!view) {
    return {
      kind: 'removed',
      last,
      bot: last && details?.identity === sharedAgentIdentity(hostId, last) ? details.bot : undefined
    }
  }
  return { kind: 'agent', view, client, bot, capabilities, live }
}
