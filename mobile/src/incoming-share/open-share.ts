import { readShareBot } from './read-share-bot'
import { hostConnectionEpoch } from '../query/host-status-query'
import { structuredOpenReveal } from '../session/native-chat/agent-session/mobile-structured-session-open-rpc'
import { isAgentSessionHandleProvider } from '../../../src/shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle'
import {
  ensureBotHomeChat,
  readHostBots,
  hostBotsKey,
  botHomeWorktreeId
} from '../bots/core/host-bots-read'
import { botPlaceClient } from '../bots/chats/use-open-bot-home'
import { LOCAL_EXECUTION_HOST_ID } from '../../../src/shared/execution-host/execution-host'
import { readWorkspaceRouteExecutionHost } from '../navigation/route-param-reader'
import { createMobileStructuredAgentSession } from '../session/native-chat/agent-session/mobile-structured-agent-session-launch'
import { openMobileStructuredSession } from '../session/native-chat/agent-session/open-mobile-structured-session'
import {
  loadMobileAgentLaunchContext,
  newTabAgentOptionsFrom
} from '../session/agent-launch/mobile-new-tab-agent-loader'
import type { RpcClient } from '../transport/rpc/rpc-client-contract'
import { prepareCreation, resolveOnce } from './share-resolution'
import { choose, stageChoice } from './inbox'
import { sameChat, targetSchema, type Batch } from './model'
import type { ShareTarget } from './share-targets'
import { canResumeChoice, selectionKey } from './share-directory'

export class SavedOffline extends Error {}

async function verifyShareBot(
  client: RpcClient,
  choice: ShareTarget,
  executionHost: string,
  current: () => boolean
) {
  if (choice.bot) {
    const listing = await readHostBots(
      client,
      hostBotsKey(choice.hostId, executionHost),
      { signal: new AbortController().signal, failWhenDisconnected: true },
      current,
      { installationId: choice.installationId, bindPeer: true }
    )
    const bot =
      listing.kind === 'bots' &&
      listing.enabled &&
      (!choice.installationId || listing.listedInstallationId === choice.installationId)
        ? listing.bots.find((b) => b.id === choice.bot?.id)
        : undefined
    if (
      !bot ||
      botHomeWorktreeId(bot) !== choice.worktreeId ||
      bot.shareViewer?.accountId !== choice.bot.shareViewer?.accountId ||
      !current()
    ) {
      throw new Error('Bot unavailable')
    }
    if (!choice.home) {
      const chats = await readShareBot(client, bot)
      if (!chats.some((c) => !c.home && c.sessionId === choice.sessionId) || !current()) {
        throw new Error('Chat unavailable')
      }
    }
  }
}

export function openShare(batch: Batch, choice: ShareTarget, paired: RpcClient | undefined | null) {
  return resolveOnce(batch.id, async () => {
    if (batch.intent && !canResumeChoice(batch, choice)) {
      throw new Error('Share target changed')
    }
    const intent = { key: selectionKey(choice), project: choice.projectKey, hostId: choice.hostId }
    const staged = {
      ...batch,
      intent: { ...intent, resolved: batch.intent?.resolved },
      reselect:
        choice.bot && (!choice.sessionId || paired?.getState() === 'connected') ? true : undefined
    }
    const previous = await stageChoice(staged, undefined, !!batch.intent)
    if (!paired || paired.getState() !== 'connected') {
      throw new SavedOffline()
    }
    const executionHost =
      choice.executionHost === undefined
        ? LOCAL_EXECUTION_HOST_ID
        : readWorkspaceRouteExecutionHost(choice.executionHost)
    if (!executionHost) {
      throw new Error('Execution host unavailable')
    }
    const client = botPlaceClient(paired, { pairedHostId: choice.hostId, executionHost })
    const epoch = hostConnectionEpoch(client)
    const current = () => paired.getState() === 'connected' && hostConnectionEpoch(client) === epoch
    await verifyShareBot(client, choice, executionHost, current)
    let target: ShareTarget = choice
    if (choice.home && choice.bot) {
      const { sessionId } = await ensureBotHomeChat(client, choice.bot.id)
      if (!sessionId || (choice.sessionId && sessionId !== choice.sessionId)) {
        throw new Error('Chat unavailable')
      }
      target = { ...choice, sessionId }
      if (!choice.sessionId) {
        staged.intent = {
          ...intent,
          key: selectionKey(target),
          resolved: targetSchema.parse(target)
        }
        await stageChoice(staged)
      }
    } else if (choice.fresh) {
      const attempt = await prepareCreation(
        batch,
        choice,
        previous,
        async () => {
          const context = await loadMobileAgentLaunchContext({
            client,
            worktreeId: choice.worktreeId,
            executionHostId: executionHost
          })
          const options = newTabAgentOptionsFrom(context.settings, context.detectedAgents).filter(
            (o) => isAgentSessionHandleProvider(o.agent)
          )
          const agent =
            options.find((o) => o.agent === choice.agentType)?.agent ?? options[0]?.agent
          if (!agent) {
            throw new Error('No agent')
          }
          return agent
        },
        async (sessionId) => {
          const result = structuredOpenReveal.interpret(
            await structuredOpenReveal.request(client, { sessionId, navigation: 'caller' })
          )
          if (
            result.ok &&
            result.sessionId === sessionId &&
            result.workspaceId === choice.worktreeId &&
            result.readable
          ) {
            return true
          }
          if (!result.ok && result.refusal.code === 'agent_session_identity_required') {
            const details = result.refusal.details
            if (
              details &&
              typeof details === 'object' &&
              'reason' in details &&
              details.reason === 'recordMissing'
            ) {
              return false
            }
          }
          throw new Error('Cannot confirm previous chat')
        },
        (next) => stageChoice(staged, next)
      )
      if (!isAgentSessionHandleProvider(attempt.agent)) {
        throw new Error('No agent')
      }
      if (attempt.kind === 'create') {
        const created = await createMobileStructuredAgentSession(
          client,
          choice.worktreeId,
          attempt.agent,
          attempt
        )
        if (created.kind !== 'created' || created.sessionId !== attempt.id) {
          throw new Error('Chat unavailable')
        }
      }
      target = { ...choice, sessionId: attempt.id, agentType: attempt.agent }
    } else if (choice.closed) {
      const result = await openMobileStructuredSession({
        client,
        source: {
          kind: 'history',
          structuredSession: { sessionId: choice.sessionId, workspaceId: choice.worktreeId },
          agent: choice.agentType
        },
        current
      })
      if (result.kind !== 'opened') {
        throw new Error('Chat unavailable')
      }
      target = {
        ...choice,
        sessionId: result.target.sessionId,
        worktreeId: result.target.worktreeId
      }
    }
    if (!choice.fresh && choice.sessionId && !sameChat(choice, target)) {
      throw new Error('Chat changed')
    }
    if (!current()) {
      throw new Error('Computer changed')
    }
    if (!choice.fresh && !choice.closed && !choice.home) {
      const result = structuredOpenReveal.interpret(
        await structuredOpenReveal.request(client, {
          sessionId: target.sessionId,
          navigation: 'caller'
        })
      )
      if (
        !result.ok ||
        !result.readable ||
        result.sessionId !== target.sessionId ||
        result.workspaceId !== target.worktreeId
      ) {
        throw new Error('Chat unavailable')
      }
    }
    if (!current()) {
      throw new Error('Computer changed')
    }
    await choose(staged, target, current)
    if (!current()) {
      throw new Error('Computer changed')
    }
    return target
  })
}
