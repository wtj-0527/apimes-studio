import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useInsertionEffect
} from 'react'
import type {
  AgentSessionQueuedMessage,
  AgentSessionQueuePause
} from '../../../../../src/shared/agent-session/requests/agent-session-queued-message-wire'
import { structuredAgentSessionHolderId } from '../../../../../src/shared/agent-session/view/structured-agent-session-holder'
import { startStructuredAgentSessionLiveRead } from '../../../../../src/shared/agent-session/view/live-read/structured-agent-session-live-read'
import {
  EMPTY_STRUCTURED_AGENT_SESSION,
  type StructuredAgentSessionAction,
  type StructuredAgentSessionState
} from '../../../../../src/shared/agent-session/view/live-read/structured-agent-session-reducer'
import { subscribeConnectionRevival } from '../../../diagnostics/connection/connection-revival-signal'
import type { RpcClient } from '../../../transport/rpc/rpc-client-contract'
import {
  createPromptSuggestionGate,
  liveStructuredPromptSuggestion,
  type PromptSuggestionNegotiation
} from './mobile-structured-subscribe-capabilities'
import {
  agentSessionReadRefusalText,
  callAgentSession
} from './mobile-structured-agent-session-rpc'
import {
  startMobileTranscriptHold,
  subscribeTranscriptAfterHold
} from './mobile-structured-transcript-subscription'
import { useMobileOlderPageLoader } from '../transcript/ingestion/use-mobile-older-page-loader'
import { useMobileUsageLimitLookback } from '../transcript/ingestion/use-mobile-usage-limit-lookback'
import { mobileStructuredAgentSessionWorking } from './mobile-structured-agent-session-working'
import { mobileLiveTextViewer } from './mobile-live-text-viewer'
import {
  reduceStructuredChatState,
  noteChatTranscript,
  storedStructuredSessionState,
  storedStructuredCopy,
  unconfirmedStructuredStateSavedAt
} from '../transcript/persistence/mobile-native-chat-transcript-writer'
import { useStoredChatTranscript } from '../transcript/persistence/use-stored-chat-transcript'
import { mobileNativeChatReaderIsAway } from '../transcript/viewport/use-mobile-native-chat-place-keeper'
import {
  useMobileStructuredOlderPages,
  type MobileStructuredEarlierPages
} from './use-mobile-structured-older-pages'

const MAX_RETAINED_SESSION_STATES = 32

/** Match desktop's 48ms coalesce window; mobile text reveal already interpolates smoothly at 30fps over 180ms. */
const STREAMED_TEXT_COALESCE_MS = 48

export function useMobileStructuredAgentState(
  args: {
    onCommandsChanged?: () => void
    client: RpcClient | null
    sessionId: string | null
    sessionKey: string | null
    enabled: boolean
    // Reacquire holds after transport loss while keeping the transcript visible through the outage.
    connected: boolean
    /** The list showing this chat: while its reader is away from the tail, a reconnect keeps their rows. */
    composerScopeKey?: string | null
  },
  showsPromptSuggestions = false
): {
  state: StructuredAgentSessionState
  stateRef: { readonly current: StructuredAgentSessionState }
  /** Null until the host publishes a queue (older hosts never do). */
  queuedMessages: AgentSessionQueuedMessage[] | null
  queuePause: AgentSessionQueuePause | null
  earlier: MobileStructuredEarlierPages
  /** When the transcript on screen was saved, while it is an earlier launch's copy no read has confirmed. */
  savedAt: number | null
  promptSuggestion: string | null
} {
  const {
    client,
    connected,
    enabled,
    composerScopeKey: readingScope = null,
    sessionId,
    sessionKey
  } = args
  const [promptSuggestionsFor, setPromptSuggestionsFor] =
    useState<PromptSuggestionNegotiation>(null)
  const commandsChanged = useRef(args.onCommandsChanged)
  useLayoutEffect(() => {
    commandsChanged.current = args.onCommandsChanged
  }, [args.onCommandsChanged])
  // Bound synchronous per-session retention so offline tab switches cannot grow memory indefinitely.
  const [sessionStates, setSessionStates] = useState<Map<string, StructuredAgentSessionState>>(
    () => new Map()
  )
  const retained = enabled && sessionKey ? sessionStates.get(sessionKey) : undefined
  const stored =
    enabled && sessionKey && !retained ? storedStructuredSessionState(sessionKey) : null
  const state = retained ?? stored ?? EMPTY_STRUCTURED_AGENT_SESSION
  // The phone's copy is written when a turn settles, on hidden and when the chat closes; never per frame.
  const liveRead = enabled && sessionKey !== null && state.status === 'ready'
  useEffect(() => {
    if (liveRead && sessionKey) {
      const isLive = () => client?.getState() === 'connected'
      noteChatTranscript(sessionKey, state, isLive, (at) => storedStructuredCopy(state, at))
    }
  }, [client, liveRead, sessionKey, state])
  const readingStore = useStoredChatTranscript({
    identity: enabled && sessionId ? sessionKey : null,
    read: !retained,
    turnSettled: liveRead && !mobileStructuredAgentSessionWorking(state)
  })
  const {
    phase: olderPages,
    load: loadOlderPages,
    supersede
  } = useMobileOlderPageLoader({ client, identity: sessionKey, connected })
  const stateRef = useRef(state)
  // The list asks for the next page from its own layout effect, which runs before this hook's would.
  useInsertionEffect(() => {
    stateRef.current = state
  }, [state])

  const apply = useCallback(
    (action: StructuredAgentSessionAction) => {
      if (!sessionKey) {
        return
      }
      setSessionStates((current) => {
        const previous =
          current.get(sessionKey) ??
          storedStructuredSessionState(sessionKey) ??
          EMPTY_STRUCTURED_AGENT_SESSION
        const next = reduceStructuredChatState(previous, action, Date.now())
        if (next === previous) {
          return current
        }
        const updated = new Map(current)
        updated.delete(sessionKey)
        updated.set(sessionKey, next)
        while (updated.size > MAX_RETAINED_SESSION_STATES) {
          const oldest = updated.keys().next().value
          if (oldest === undefined) {
            break
          }
          updated.delete(oldest)
        }
        return updated
      })
    },
    [sessionKey]
  )
  // A new epoch disowns the window a stopped or running read was for.
  const epoch = state.epoch
  useEffect(() => supersede, [epoch, supersede])
  useEffect(() => {
    setPromptSuggestionsFor(null)
    if (!client || !sessionId || !enabled) {
      return
    }
    if (!connected || readingStore) {
      return
    }
    apply({ type: 'loading' })
    const holderId = structuredAgentSessionHolderId('mobile-chat')
    let ended = false
    const hold = startMobileTranscriptHold(client, sessionId, holderId, () => ended)
    const promptSuggestionGate = createPromptSuggestionGate(
      { sessionKey, client },
      () => ended,
      setPromptSuggestionsFor
    )
    const read = startStructuredAgentSessionLiveRead({
      applyRequests: apply,
      applyEvent: (event, options) => {
        const keepsHistory = readingScope !== null && mobileNativeChatReaderIsAway(readingScope)
        apply({ type: 'event', event, ...options, keepsHistory })
        promptSuggestionGate.onEvent(event)
        if (event.type !== 'end' && event.commandsChanged) {
          commandsChanged.current?.()
        }
      },
      applyError: (message, refusal) => {
        if (stateRef.current.epoch !== null && refusal === undefined) {
          return
        }
        apply(
          refusal
            ? { type: 'error', message: agentSessionReadRefusalText(refusal), refusal }
            : { type: 'error', message }
        )
      },
      getCursor: () => stateRef.current.cursor,
      onContactLost: promptSuggestionGate.onContactLost,
      // Older pages check the window they land in, so a reopened stream leaves them running.
      onHistoryReadInvalidated: () => {},
      readCurrentRequests: (request) =>
        callAgentSession(client, 'agentSession.currentRequests', request),
      sessionId,
      subscribe: subscribeTranscriptAfterHold(
        client,
        hold.held,
        () => ended,
        promptSuggestionGate.onOpen
      ),
      coalesce: { ms: STREAMED_TEXT_COALESCE_MS },
      textAppend: hold.cached
        ? (hold.cached.textAppend ?? undefined)
        : hold.capabilities!.then((caps) => caps.textAppend),
      liveTextViewer: mobileLiveTextViewer(client, sessionId, hold),
      ...(showsPromptSuggestions
        ? {
            promptSuggestions: hold.cached
              ? hold.cached.promptSuggestions
              : hold.capabilities!.then((caps) => caps.promptSuggestions)
          }
        : {}),
      subscribeRetryNow: subscribeConnectionRevival
    })
    return () => {
      ended = true
      read.dispose()
      hold.release()
    }
  }, [
    apply,
    client,
    connected,
    enabled,
    readingScope,
    readingStore,
    sessionId,
    sessionKey,
    showsPromptSuggestions
  ])

  const earlier = useMobileStructuredOlderPages({
    client,
    sessionId,
    sessionKey,
    connected,
    state,
    stateRef,
    apply,
    olderPages,
    loadOlderPages
  })

  useMobileUsageLimitLookback({
    state,
    sessionKey,
    loadingEarlier: earlier.olderPages === 'loading',
    loadEarlier: earlier.loadEarlier
  })

  // A published null is an empty queue; only an absent list is no claim.
  const queuedMessages = state.queuedMessages === undefined ? null : (state.queuedMessages ?? [])
  const savedAt = unconfirmedStructuredStateSavedAt(state)
  return {
    state,
    stateRef,
    queuedMessages,
    queuePause: state.queuePause ?? null,
    earlier,
    savedAt,
    promptSuggestion: liveStructuredPromptSuggestion(
      state,
      savedAt,
      queuedMessages?.length ?? 0,
      promptSuggestionsFor,
      { enabled, connected, showsPromptSuggestions, sessionKey, client }
    )
  }
}
