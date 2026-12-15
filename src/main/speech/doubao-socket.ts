import { randomUUID } from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import WebSocket from 'ws'
import { createRoutedWebSocketAgentSelector } from '../network/websocket-proxy-route'
import { doubaoAsrUrl, doubaoHandshakeHeaders } from './doubao-asr-protocol'
import type { DoubaoSpeechProvider } from '../../shared/speech/speech-types'

const CONNECT_TIMEOUT_MS = 10_000

const selectAgent = createRoutedWebSocketAgentSelector()

export type DoubaoSessionOptions = {
  url?: string
  /** Tests and the mock server skip the proxy route. */
  agent?: 'direct'
}

export function openDoubaoSocket(
  provider: DoubaoSpeechProvider,
  options: DoubaoSessionOptions = {}
): WebSocket {
  const url = options.url ?? doubaoAsrUrl()
  return new WebSocket(url, {
    headers: doubaoHandshakeHeaders(provider.apiKey, provider.resourceId, randomUUID()),
    handshakeTimeout: CONNECT_TIMEOUT_MS,
    ...(options.agent === 'direct' ? {} : { agent: selectAgent(url) })
  })
}

/** Removes the key from server or socket text before it reaches logs or the UI. */
export function redactDoubaoKey(message: string, apiKey: string): string {
  return apiKey.length >= 8 ? message.split(apiKey).join('[redacted]') : message
}

function firstHeader(res: Pick<IncomingMessage, 'headers'>, name: string): string {
  const value = res.headers[name]
  return (Array.isArray(value) ? value[0] : value) ?? ''
}

/** Turns a refused handshake into a message; 401/403 mean the key or its plan. */
export function handshakeErrorMessage(
  res: Pick<IncomingMessage, 'statusCode' | 'headers'>
): string {
  const status = res.statusCode
  if (status === 401 || status === 403) {
    return 'Doubao rejected this API key. Check the key and its speech recognition plan.'
  }
  const detail = firstHeader(res, 'x-api-message') || firstHeader(res, 'x-tt-logid')
  return `Doubao refused the connection (HTTP ${status ?? 'unknown'})${detail ? `: ${detail}` : ''}`
}

/** Refuses a key Doubao rejects at the handshake; offline or other failures still save, like OpenAI keys. */
export async function rejectUnauthorizedDoubaoKey(
  provider: DoubaoSpeechProvider,
  options: DoubaoSessionOptions = {}
): Promise<void> {
  const socket = openDoubaoSocket(provider, options)
  const refused = await new Promise<IncomingMessage | null>((resolve) => {
    socket.once('unexpected-response', (_req, res) => resolve(res))
    socket.once('open', () => resolve(null))
    socket.once('error', () => resolve(null))
  })
  socket.terminate()
  if (refused?.statusCode === 401 || refused?.statusCode === 403) {
    throw new Error(handshakeErrorMessage(refused))
  }
}
