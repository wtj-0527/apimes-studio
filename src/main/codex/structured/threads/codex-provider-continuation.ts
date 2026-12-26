import { join } from 'node:path'
import { isApimesForkActive } from '../../../../shared/branding/apimes-fork-mode'
import type { openCodexThread } from './codex-structured-thread-open'
import { LEGACY_CODEX_PROVIDER_ID } from '../../../../shared/apimes/apimes-legacy-names'
import { CODEX_PROVIDER_ID } from '../../../../shared/apimes/apimes/apimes-agent-routing'
import { extractString } from '../../../../shared/text/trimmed-string'
import { asRecord } from '../../../ai-vault/parsing/session-record-fields'
import { AgentSessionAcquisitionRefusal } from '../../../native-chat/agent-session-wire/providers/structured-agent-session-adapter-errors'
import { readCodexLocalHistory } from '../../../native-chat/transcript-history/codex/codex-local-history'
import { isCodexAppServerRequestError } from '../../app-server/codex-app-server-request-error'
import type { CodexAppServerConnection } from '../../app-server/codex-app-server-connection-types'

type Item = Record<string, unknown>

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

// A native fork carries encrypted reasoning verbatim. Replay only portable response items
// when the destination cannot use the source provider's ciphertext.
async function portableHistory(home: string, path: string, id: string, signal?: AbortSignal) {
  const history: Item[] = []
  const turns: number[] = []
  let encrypted = false
  let bytes = 0
  let verified = false
  function append(item: Item) {
    if (item.encrypted_content) {
      encrypted = true
      if (
        item.type === 'reasoning' ||
        item.type === 'compaction' ||
        item.type === 'context_compaction'
      ) {
        return
      }
      item = { ...item }
      delete item.encrypted_content
    }
    bytes += Buffer.byteLength(JSON.stringify(item))
    if (bytes > 16 * 1024 * 1024) {
      throw AgentSessionAcquisitionRefusal.historyTooLarge('Codex history exceeds the replay limit')
    }
    history.push(item)
  }
  await readCodexLocalHistory({
    filePath: path,
    roots: [join(home, 'sessions')],
    visit: () => {},
    visitRecord: ({ record, selected }) => {
      signal?.throwIfAborted()
      const payload = asRecord(record?.payload)
      if (!record || !payload) {
        throw new Error('Invalid Codex history record')
      }
      if (selected && record.type === 'session_meta') {
        verified = payload.id === id
      }
      if (record.type === 'response_item') {
        append(payload)
      }
      if (record.type === 'event_msg' && payload.type === 'task_started') {
        turns.push(history.length)
      }
      if (record.type === 'event_msg' && payload.type === 'thread_rolled_back') {
        const count = Number(payload.num_turns)
        if (!Number.isSafeInteger(count) || count < 1 || count > turns.length) {
          throw new Error('Invalid Codex rollback')
        }
        history.length = turns[turns.length - count]!
        turns.length -= count
      }
      if (record.type === 'compacted' && Array.isArray(payload.replacement_history)) {
        const items = payload.replacement_history.map(asRecord)
        if (
          items.some((item) => item?.type === 'compaction' || item?.type === 'context_compaction')
        ) {
          encrypted = true
          return
        }
        history.length = turns.length = bytes = 0
        for (const item of items) {
          if (!item) {
            throw new Error('Invalid Codex compaction')
          }
          append(item)
        }
      }
    }
  })
  if (!verified || !history.length) {
    throw new Error('Missing Codex history')
  }
  return encrypted ? history : null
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
  if (modelProvider === provider) {
    const parent = extractString(source.forkedFromId)
    if (!parent) {
      return null
    }
    const previous = await read(parent).catch(() => null)
    if (previous?.modelProvider !== LEGACY_CODEX_PROVIDER_ID) {
      return null
    }
  } else if (!managed(provider) && !managed(modelProvider)) {
    return null
  }
  signal?.throwIfAborted()
  if (asRecord(source.status)?.type === 'active') {
    throw new AgentSessionAcquisitionRefusal(
      'Codex is still working on this thread',
      'conversationOpenElsewhere'
    )
  }
  const history =
    typeof source.path === 'string'
      ? await portableHistory(home, source.path, threadId, signal).catch((error: unknown) => {
          signal?.throwIfAborted()
          throw providerHistoryUnavailable(error)
        })
      : null
  if (provider === modelProvider && !history) {
    return null
  }
  const model = input.model ?? extractString(source.model)
  return { modelProvider, ...(model ? { model } : {}), history }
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
