import { randomUUID } from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import WebSocket from 'ws'
import { resampleToRate } from './stt-audio-resample'
import { createRoutedWebSocketAgentSelector } from '../network/websocket-proxy-route'
import {
  doubaoAsrUrl,
  decodeDoubaoServerMessage,
  doubaoHandshakeHeaders,
  encodeDoubaoAudioRequest,
  encodeDoubaoFullClientRequest,
  type DoubaoUtterance
} from './doubao-asr-protocol'
import type { DoubaoSpeechProvider } from '../../shared/speech/speech-types'
import type { SttEventSink } from './stt-service'
import {
  CLOUD_TRANSCRIPTION_SAMPLE_RATE,
  MAX_CLOUD_TRANSCRIPTION_SECONDS
} from '../../shared/speech/dictation/dictation-finish-deadlines'

const MAX_AUDIO_SAMPLES = MAX_CLOUD_TRANSCRIPTION_SECONDS * CLOUD_TRANSCRIPTION_SAMPLE_RATE
// Volcengine recommends 200 ms packets for the bidirectional endpoints.
const PACKET_SAMPLES = CLOUD_TRANSCRIPTION_SAMPLE_RATE / 5
const CONNECT_TIMEOUT_MS = 10_000
// The async endpoint answers the last packet within a second or two of the final words.
const FINISH_TIMEOUT_MS = 15_000

const selectAgent = createRoutedWebSocketAgentSelector()

export type DoubaoSessionOptions = {
  url?: string
  /** Tests and the mock server skip the proxy route. */
  agent?: 'direct'
}

export function float32ToPcm16(samples: Float32Array): Buffer {
  const out = Buffer.alloc(samples.length * 2)
  for (let i = 0; i < samples.length; i += 1) {
    const clamped = Math.max(-1, Math.min(1, samples[i]))
    out.writeInt16LE(Math.round(clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff), i * 2)
  }
  return out
}

export function doubaoFullClientRequest(): Record<string, unknown> {
  return {
    user: { uid: 'apimes-studio' },
    audio: {
      format: 'pcm',
      codec: 'raw',
      rate: CLOUD_TRANSCRIPTION_SAMPLE_RATE,
      bits: 16,
      channel: 1
    },
    request: {
      model_name: 'bigmodel',
      enable_itn: true,
      enable_punc: true,
      show_utterances: true,
      result_type: 'full'
    }
  }
}

/** Removes the key from server or socket text before it reaches logs or the UI. */
export function redactDoubaoKey(message: string, apiKey: string): string {
  return apiKey.length >= 8 ? message.split(apiKey).join('[redacted]') : message
}

/** Streams audio to Doubao as it is spoken; definite sentences arrive as finals, the rest as partials. */
export class DoubaoTranscriptionSession {
  private socket: WebSocket | null = null
  private pending: Float32Array[] = []
  private pendingSamples = 0
  private audioSamples = 0
  private committedUtterances = 0
  private committedTextLength = 0
  private lastPartial = ''
  private tail = ''
  private failure: Error | null = null
  private canceled = false
  private closing = false
  private finished: { resolve: () => void; reject: (error: Error) => void } | null = null
  private apiKey = ''

  constructor(
    private readonly readProvider: () => Promise<DoubaoSpeechProvider>,
    private readonly sink: () => SttEventSink,
    private readonly options: DoubaoSessionOptions = {}
  ) {}

  /** Opens the stream; rejects on a refused key so the dictation never shows as started. */
  async start(): Promise<void> {
    const provider = await this.readProvider()
    this.apiKey = provider.apiKey
    const url = this.options.url ?? doubaoAsrUrl()
    const socket = new WebSocket(url, {
      headers: doubaoHandshakeHeaders(provider.apiKey, provider.resourceId, randomUUID()),
      handshakeTimeout: CONNECT_TIMEOUT_MS,
      ...(this.options.agent === 'direct' ? {} : { agent: selectAgent(url) })
    })
    this.socket = socket
    await new Promise<void>((resolve, reject) => {
      const onUnexpected = (_req: unknown, res: IncomingMessage): void => {
        const detail = firstHeader(res, 'x-api-message') || firstHeader(res, 'x-tt-logid')
        reject(new Error(handshakeErrorMessage(res.statusCode, detail)))
        socket.terminate()
      }
      socket.once('unexpected-response', onUnexpected)
      socket.once('open', () => {
        socket.off('unexpected-response', onUnexpected)
        resolve()
      })
      socket.once('error', (error) => reject(this.cleanError(error)))
    })
    socket.on('message', (data: Buffer) => this.onMessage(data))
    socket.on('error', (error) => this.fail(this.cleanError(error)))
    socket.on('close', () => {
      if (!this.finished && !this.closing) {
        this.fail(new Error('Doubao closed the connection'))
      }
      this.finished?.reject(this.failure ?? new Error('Doubao closed the connection'))
    })
    socket.send(encodeDoubaoFullClientRequest(doubaoFullClientRequest()))
    this.flush(false)
  }

  cancel(): void {
    this.canceled = true
    this.closing = true
    this.pending = []
    this.socket?.terminate()
    this.socket = null
  }

  /** Keeps up to the same 10-minute cap as uploads; returns true on the chunk that reaches it. */
  feedAudio(samples: Float32Array, sampleRate: number): boolean {
    const room = MAX_AUDIO_SAMPLES - this.audioSamples
    if (this.canceled || this.failure || room <= 0) {
      return false
    }
    const kept = resampleToRate(samples, sampleRate, CLOUD_TRANSCRIPTION_SAMPLE_RATE).slice(0, room)
    this.audioSamples += kept.length
    this.pending.push(kept)
    this.pendingSamples += kept.length
    if (this.pendingSamples >= PACKET_SAMPLES) {
      this.flush(false)
    }
    return this.audioSamples === MAX_AUDIO_SAMPLES
  }

  /** Sends the last packet and resolves with the words not yet emitted as a final. */
  async finish(): Promise<string> {
    if (this.failure) {
      throw this.failure
    }
    const socket = this.socket
    if (!socket || socket.readyState !== WebSocket.OPEN) {
      return this.tail
    }
    const done = new Promise<void>((resolve, reject) => {
      this.finished = { resolve, reject }
    })
    const timer = setTimeout(
      () =>
        this.finished?.reject(
          new Error('Doubao transcription timed out. Check your connection and try again.')
        ),
      FINISH_TIMEOUT_MS
    )
    try {
      this.flush(true)
      await done
      return this.tail
    } finally {
      clearTimeout(timer)
      this.finished = null
      this.closing = true
      socket.close()
      this.socket = null
    }
  }

  private flush(last: boolean): void {
    const socket = this.socket
    if (!socket || socket.readyState !== WebSocket.OPEN) {
      return
    }
    if (this.pendingSamples === 0 && !last) {
      return
    }
    const joined = new Float32Array(this.pendingSamples)
    let offset = 0
    for (const chunk of this.pending) {
      joined.set(chunk, offset)
      offset += chunk.length
    }
    this.pending = []
    this.pendingSamples = 0
    socket.send(encodeDoubaoAudioRequest(float32ToPcm16(joined), last))
  }

  private onMessage(data: Buffer): void {
    let message: ReturnType<typeof decodeDoubaoServerMessage>
    try {
      message = decodeDoubaoServerMessage(data)
    } catch (error) {
      this.fail(error instanceof Error ? error : new Error(String(error)))
      return
    }
    if (message.type === 'error') {
      this.fail(
        new Error(
          `Doubao transcription failed (${message.code}): ${redactDoubaoKey(message.message, this.apiKey)}`
        )
      )
      return
    }
    this.acceptResult(message.text, message.utterances)
    if (message.last) {
      this.finished?.resolve()
    }
  }

  private acceptResult(text: string, utterances: DoubaoUtterance[]): void {
    if (this.canceled) {
      return
    }
    const sink = this.sink()
    if (utterances.length > 0) {
      let end = this.committedUtterances
      while (end < utterances.length && utterances[end].definite) {
        end += 1
      }
      const newlyDefinite = utterances
        .slice(this.committedUtterances, end)
        .map((u) => u.text)
        .join('')
      if (end > this.committedUtterances) {
        this.committedUtterances = end
        this.committedTextLength = utterances
          .slice(0, end)
          .reduce((sum, u) => sum + u.text.length, 0)
        if (newlyDefinite.trim()) {
          sink({ type: 'final', text: newlyDefinite.trim() })
        }
        this.lastPartial = ''
      }
      this.tail = utterances
        .slice(end)
        .map((u) => u.text)
        .join('')
        .trim()
    } else {
      this.tail = text.slice(this.committedTextLength).trim()
    }
    if (this.tail !== this.lastPartial) {
      this.lastPartial = this.tail
      sink({ type: 'partial', text: this.tail })
    }
  }

  private fail(error: Error): void {
    if (this.failure || this.canceled) {
      return
    }
    this.failure = error
    if (this.finished) {
      this.finished.reject(error)
    } else {
      this.sink()({ type: 'error', error: error.message })
    }
    this.socket?.terminate()
  }

  private cleanError(error: Error): Error {
    return new Error(redactDoubaoKey(error.message, this.apiKey))
  }
}

function firstHeader(res: IncomingMessage, name: string): string {
  const value = res.headers[name]
  return (Array.isArray(value) ? value[0] : value) ?? ''
}

function handshakeErrorMessage(status: number | undefined, detail: string): string {
  if (status === 401 || status === 403) {
    return 'Doubao rejected this API key. Check the key and its speech recognition plan.'
  }
  return `Doubao refused the connection (HTTP ${status ?? 'unknown'})${detail ? `: ${detail}` : ''}`
}

/** Refuses a key Doubao rejects at the handshake; offline or other failures still save, like OpenAI keys. */
export async function rejectUnauthorizedDoubaoKey(
  provider: DoubaoSpeechProvider,
  options: DoubaoSessionOptions = {}
): Promise<void> {
  const url = options.url ?? doubaoAsrUrl()
  const socket = new WebSocket(url, {
    headers: doubaoHandshakeHeaders(provider.apiKey, provider.resourceId, randomUUID()),
    handshakeTimeout: CONNECT_TIMEOUT_MS,
    ...(options.agent === 'direct' ? {} : { agent: selectAgent(url) })
  })
  const status = await new Promise<number | null>((resolve) => {
    socket.once('unexpected-response', (_req, res) => resolve(res.statusCode ?? null))
    socket.once('open', () => resolve(null))
    socket.once('error', () => resolve(null))
  })
  socket.terminate()
  if (status === 401 || status === 403) {
    throw new Error(handshakeErrorMessage(status, ''))
  }
}
