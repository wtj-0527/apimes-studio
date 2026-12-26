import { waitForHistorySlot } from './share-history-limit'
import { useEffect, useRef, useState } from 'react'
import { useQueries } from '@tanstack/react-query'
import { SHARE_DIRECTORY_CAPABILITY } from '../../../src/shared/ai-vault/contracts/ai-vault-runtime-capabilities'
import { LOCAL_EXECUTION_HOST_ID } from '../../../src/shared/execution-host/execution-host'
import {
  agentHistorySessionScan,
  agentHistoryCapabilityRead
} from '../agent-history/mobile-agent-history-operations'
import { mobileAiVaultScanScopeArgs } from '../agent-history/agent-history-scope-paths'
import { MOBILE_AI_VAULT_CAPABILITY } from '../agent-history/agent-history-capability'
import { botPlaceClient } from '../bots/chats/use-open-bot-home'
import { readWorkspaceRouteExecutionHost } from '../navigation/route-param-reader'
import type { RpcClient } from '../transport/rpc/rpc-client-contract'
import { projectHistory, type Project } from './share-directory'
async function readProject(project: Project, paired: RpcClient, signal: AbortSignal) {
  const { entry, rows } = project
  const client = botPlaceClient(paired, {
    pairedHostId: entry.hostId,
    executionHost: readWorkspaceRouteExecutionHost(entry.executionHost) ?? LOCAL_EXECUTION_HOST_ID
  })
  const status = agentHistoryCapabilityRead.interpret(
    await agentHistoryCapabilityRead.request(client)
  )
  const capabilities = status.capabilities ?? []
  const modern = capabilities.includes(SHARE_DIRECTORY_CAPABILITY)
  if (!modern && !capabilities.includes(MOBILE_AI_VAULT_CAPABILITY)) {
    return { modern: false, chats: [] }
  }
  const sessions: unknown[] = []
  for (let i = 0; i < rows.length; i += 100) {
    const chunk = rows.slice(i, i + 100)
    const params = modern
      ? { shareWorkspaces: chunk.map((r) => r.worktreeId) }
      : mobileAiVaultScanScopeArgs(
          'project',
          chunk.map((r) => r.path)
        )
    const reply = agentHistorySessionScan.interpret(
      await agentHistorySessionScan.request(client, { limit: 500, ...params }, { signal })
    )
    sessions.push(...reply.sessions)
  }
  return projectHistory(project, sessions, modern)
}
export function useShareHistory(
  projects: Project[],
  home: { hostId: string; client: RpcClient | null }[],
  requested: readonly string[],
  background: boolean
) {
  const starts = useRef(new Map<string, number>())
  const [count, setCount] = useState(0)
  useEffect(() => {
    if (!background || count >= projects.length) {
      return
    }
    const timer = setTimeout(() => setCount((n) => n + 1), count ? 450 : 1500)
    return () => clearTimeout(timer)
  }, [background, count, projects.length])
  return useQueries({
    queries: projects.map((project, i) => {
      const client = home.find((h) => h.hostId === project.entry.hostId)?.client
      const enabled =
        !!client &&
        project.rows.length > 0 &&
        (i < count || requested.includes('*') || requested.includes(project.entry.projectKey ?? ''))
      return {
        queryKey: [
          background ? 'share-snapshot' : 'share-directory',
          project.entry.projectKey,
          project.rows.map((r) => [r.worktreeId, r.lastActivityAt])
        ],
        placeholderData: (
          prior: Awaited<ReturnType<typeof readProject>> | undefined,
          previous: { queryKey: readonly unknown[] } | undefined
        ) => (previous?.queryKey[1] === project.entry.projectKey ? prior : undefined),
        enabled,
        queryFn: async ({ signal }: { signal: AbortSignal }) => {
          if (!client) {
            throw new Error('Offline')
          }
          if (background && project.entry.projectKey) {
            await waitForHistorySlot(starts.current, project.entry.projectKey, signal)
          }
          return readProject(project, client, signal)
        },
        staleTime: background ? 60000 : 0,
        refetchOnWindowFocus: !background,
        retry: false
      }
    })
  })
}
