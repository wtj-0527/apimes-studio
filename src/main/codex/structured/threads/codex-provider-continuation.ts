import { portableHistory } from './codex-portable-history'
import { isApimesForkActive } from '../../../../shared/branding/apimes-fork-mode'
import type { openCodexThread } from './codex-structured-thread-open'
import { LEGACY_CODEX_PROVIDER_ID } from '../../../../shared/apimes/apimes-legacy-names'
import {
  APIMES_DEFAULT_BASE_URL,
  CODEX_PROVIDER_ID
} from '../../../../shared/apimes/apimes/apimes-agent-routing'
import { extractString } from '../../../../shared/text/trimmed-string'
import { asRecord } from '../../../ai-vault/parsing/session-record-fields'
import { AgentSessionAcquisitionRefusal } from '../../../native-chat/agent-session-wire/providers/structured-agent-session-adapter-errors'
import { isCodexAppServerRequestError } from '../../app-server/codex-app-server-request-error'
import type { CodexAppServerConnection } from '../../app-server/codex-app-server-connection-types'

function providerHistoryUnavailable(cause: unknown): AgentSessionAcquisitionRefusal {
  return Object.assign(
    new AgentSessionAcquisitionRefusal(
      'Codex could not restore this history on the selected provider',
      'codexProviderHistoryUnavailable'
    ),
    { cause }
  )
}

function managed(provider: string): boolean {
  return provider === CODEX_PROVIDER_ID || provider === LEGACY_CODEX_PROVIDER_ID
}

// Both shipped provider names use the same Responses endpoint. Respect custom endpoints.
function renamedProvider(config: Record<string, unknown>, source: string, target: string): boolean {
  if (source !== LEGACY_CODEX_PROVIDER_ID || target !== CODEX_PROVIDER_ID) {
    return false
  }
  const providers = asRecord(config.model_providers)
  const endpoint = (id: string) =>
    extractString(asRecord(providers?.[id])?.base_url)?.replace(/\/+$/, '') ??
    `${APIMES_DEFAULT_BASE_URL}/v1`
  return endpoint(source) === endpoint(target)
}

async function codexProviderContinuation(
  connection: Pick<CodexAppServerConnection, 'request'>,
  input: { threadId: string; home: string; cwd: string; model?: string; configRead?: unknown },
  signal?: AbortSignal
) {
  const { threadId, home, cwd } = input
  const read = async (id: string) =>
    asRecord(
      asRecord(
        await connection.request(
          'thread/read',
          { threadId: id, includeTurns: false },
          { timeoutMs: 5000 }
        )
      )?.thread
    )
  const source = await read(threadId).catch((error: unknown) => {
    // Let resume handle archived and never-saved threads.
    if (
      isCodexAppServerRequestError(error) &&
      /no rollout found|is archived|not found|not materialized/i.test(error.message)
    ) {
      return null
    }
    throw error
  })
  const provider = extractString(source?.modelProvider)
  if (
    !source ||
    source.id !== threadId ||
    !provider ||
    (!managed(provider) && provider !== 'openai')
  ) {
    return null
  }
  const response =
    input.configRead ?? (await connection.request('config/read', { cwd }, { timeoutMs: 3000 }))
  const config = asRecord(asRecord(response)?.config)
  if (!config) {
    throw new Error('Codex did not report its current configuration')
  }
  const modelProvider = extractString(config.model_provider) ?? 'openai'
  if (modelProvider === provider || (!managed(provider) && !managed(modelProvider))) {
    return null
  }
  signal?.throwIfAborted()
  if (asRecord(source.status)?.type === 'active') {
    throw new AgentSessionAcquisitionRefusal(
      'Codex is still working on this thread',
      'conversationOpenElsewhere'
    )
  }
  const model = input.model ?? extractString(source.model)
  const route = { modelProvider, ...(model ? { model } : {}) }
  if (renamedProvider(config, provider, modelProvider)) {
    return { ...route, history: null }
  }
  if (typeof source.path !== 'string') {
    throw providerHistoryUnavailable(new Error('Codex did not return a saved history path'))
  }
  try {
    const history = await portableHistory(home, source.path, threadId, config, signal)
    return { ...route, history }
  } catch (error) {
    signal?.throwIfAborted()
    throw providerHistoryUnavailable(error)
  }
}

export async function openProviderContinuation(
  connection: Pick<CodexAppServerConnection, 'request'>,
  launch: Parameters<typeof openCodexThread>[1],
  threadSettings: Record<string, unknown>,
  timeoutMs: number | null | undefined,
  signal?: AbortSignal
) {
  signal?.throwIfAborted()
  const resumeThreadId = launch.resumeThreadId
  const continuation =
    resumeThreadId && launch.codexHome && !launch.ephemeral && isApimesForkActive()
      ? await codexProviderContinuation(
          connection,
          {
            threadId: resumeThreadId,
            home: launch.codexHome,
            cwd: launch.cwd,
            model: launch.model,
            configRead: launch.configRead
          },
          signal
        )
      : null
  if (continuation) {
    signal?.throwIfAborted()
    const { history, ...route } = continuation
    const settings = {
      ...threadSettings,
      ...route,
      excludeTurns: true,
      developerInstructions: launch.developerInstructions
    }
    try {
      const opened = history
        ? await connection.request(
            'thread/resume',
            { ...settings, threadId: '', history },
            { timeoutMs }
          )
        : await connection.request(
            'thread/fork',
            { ...settings, threadId: resumeThreadId, threadSource: 'user' },
            { timeoutMs }
          )
      const result = asRecord(opened)
      const thread = asRecord(result?.thread)
      if (
        !thread?.id ||
        thread.id === resumeThreadId ||
        (result?.modelProvider ?? thread.modelProvider) !== continuation.modelProvider
      ) {
        throw providerHistoryUnavailable(
          new Error('Codex did not open the chat with the selected provider')
        )
      }
      return { opened }
    } catch (error) {
      if (!isCodexAppServerRequestError(error) || /mcp_servers/.test(error.message)) {
        throw error
      }
      throw providerHistoryUnavailable(error)
    }
  }
  return null
}
