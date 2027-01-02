import { RELAY_CLOSE_CODE } from '@apimes-cloud/relay-contract/close-codes'
import {
  RELAY_PHONE_APP_TOKEN_HEADER,
  RELAY_PHONE_AUTH_HEADER,
  RELAY_PHONE_E2EE_HELLO_HEADER,
  RELAY_PHONE_INSTALL_HEADER
} from '@apimes-cloud/relay-contract/control-messages'
import { RELAY_PROTOCOL_LIMITS } from '@apimes-cloud/relay-contract/protocol-limits'
import type { IncomingHttpHeaders } from 'node:http'
import { WebSocket } from 'ws'
import { closeRelayWebSocket } from '../connections/relay-websocket-close.js'
import { wireSplice, type ProcessQueuedByteBudget } from '../connections/splice-forwarder.js'
import { hopHeaders } from './forwarder-protocol.js'

const DIAL_TIMEOUT_MS = 10_000
const PASSED_ON = [
  RELAY_PHONE_APP_TOKEN_HEADER,
  RELAY_PHONE_INSTALL_HEADER,
  RELAY_PHONE_E2EE_HELLO_HEADER
]

/** Carries a phone that reached the wrong relay to the one its computer is on. */
export function bridgePhone(input: {
  journal?: { bridges: number }
  phone: WebSocket
  relayUrl: string
  key: string
  source: string
  relayHostId: string
  credential: string
  headers: IncomingHttpHeaders
  budget: ProcessQueuedByteBudget
  dropLeadingFrame?: () => ((data: WebSocket.RawData, binary: boolean) => boolean) | undefined
}): WebSocket {
  const { phone, relayUrl, relayHostId, credential } = input
  const headers: Record<string, string> = {
    [RELAY_PHONE_AUTH_HEADER]: `Bearer ${credential}`,
    ...hopHeaders(input.key, input.source)
  }
  for (const name of PASSED_ON) {
    const value = input.headers[name]
    if (typeof value === 'string') {
      headers[name] = value
    }
  }
  const url = new URL(`/v1/connect/${relayHostId}`, relayUrl)
  url.protocol = url.protocol === 'http:' ? 'ws:' : 'wss:'
  const relay = new WebSocket(url, {
    headers,
    perMessageDeflate: false,
    maxPayload: RELAY_PROTOCOL_LIMITS.maxFrameBytes,
    handshakeTimeout: DIAL_TIMEOUT_MS
  })
  const journal = input.journal
  if (journal) {
    journal.bridges++
    relay.once('close', () => journal.bridges--)
  }
  // Nothing the phone sends may arrive before there is somewhere to send it.
  phone.pause()
  relay.on('error', () => {})
  // Before the splice's own listener, so the phone gets the other relay's reason.
  relay.once('close', (code, reason) => {
    phone.resume()
    const told = code >= 4000 && code < 5000
    closeRelayWebSocket(
      phone,
      told ? code : RELAY_CLOSE_CODE.DRAINING,
      told ? reason.toString() : 'other relay unavailable'
    )
  })
  phone.once('close', () => {
    if (relay.readyState === relay.CONNECTING) {
      relay.terminate()
    }
  })
  relay.once('open', () => {
    if (phone.readyState !== phone.OPEN) {
      relay.terminate()
      return
    }
    wireSplice({
      client: phone,
      host: relay,
      budget: input.budget,
      onClose: () => {},
      dropLeadingClientFrame: input.dropLeadingFrame?.()
    })
    phone.resume()
  })
  return relay
}
