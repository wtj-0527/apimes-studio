import { sha256 } from '@noble/hashes/sha256'
import { bytesToHex } from '@noble/hashes/utils'
import { decodeCanonicalBase64Bytes } from '../encryption/base64-byte-codec'
import type { RpcResponse } from '../rpc/rpc-wire-types'
import type { StableLogicalRpcClient } from './stable-logical-rpc-client'

type Client = StableLogicalRpcClient
type Read = (params: unknown) => Promise<RpcResponse>
export type Peer = {
  client: Client
  sessionId: string
  generation: number
  ready: boolean
  active: boolean
  next: number
  pending: Map<number, (data: string | null) => void>
  timer: ReturnType<typeof setTimeout>
}
const peers = new Map<Client, Peer>()
const cooldown = new WeakMap<Client, number>()
const watchers = new Set<() => void>()
let revision = 0
export const snapshot = () => revision
export function subscribe(listener: () => void) {
  watchers.add(listener)
  return () => {
    watchers.delete(listener)
  }
}
function publish() {
  revision++
  watchers.forEach((fn) => fn())
}
export const downloads = () => Array.from(peers.values())
export const downloading = (client: object) =>
  downloads().some((peer) => peer.client === client && peer.active)
let newId: (() => string) | null = null
export function configureDownloads(id: (() => string) | null) {
  newId = id
  if (!id) {
    downloads().forEach(stop)
  }
  publish()
}
export function current(peer: Peer) {
  return (
    peers.get(peer.client) === peer &&
    peer.generation === peer.client.getGeneration() &&
    peer.client.getActivePath() === 'relay' &&
    peer.client.getState() === 'connected'
  )
}
export function stop(peer: Peer) {
  if (peers.get(peer.client) !== peer) {
    return
  }
  peers.delete(peer.client)
  clearTimeout(peer.timer)
  peer.pending.forEach((resolve) => resolve(null))
  peer.pending.clear()
  cooldown.set(peer.client, Date.now() + 30000)
  publish()
}
export function disconnectPeer(client: Client) {
  const peer = peers.get(client)
  if (peer) {
    stop(peer)
  }
}

function begin(client: Client, id: () => string) {
  if (peers.size >= 2 || (cooldown.get(client) ?? 0) > Date.now()) {
    return
  }
  const peer: Peer = {
    client,
    sessionId: id(),
    generation: client.getGeneration(),
    next: 1,
    pending: new Map(),
    ready: false,
    active: false,
    timer: setTimeout(() => stop(peer), 20000)
  }
  peers.set(client, peer)
  publish()
}

export function readWithPeer(
  client: Client,
  method: string,
  params: unknown,
  signal: AbortSignal | undefined,
  read: Read
) {
  if (
    !newId ||
    client.getActivePath() !== 'relay' ||
    client.getState() !== 'connected' ||
    ![
      'files.readChunk',
      'files.readTerminalArtifactChunk',
      'agentSessionAttachment.readTextChunk'
    ].includes(method) ||
    !params ||
    typeof params !== 'object' ||
    signal?.aborted
  ) {
    return read(params)
  }
  const peer = peers.get(client)
  if (!peer) {
    begin(client, newId)
    return read(params)
  }
  if (!current(peer) || !peer.ready || peer.pending.size >= 4) {
    return read(params)
  }
  return receive(peer, params, signal, read)
}

async function receive(peer: Peer, params: object, signal: AbortSignal | undefined, read: Read) {
  const id = peer.next++
  const frame = new Promise<string | null>((resolve) => peer.pending.set(id, resolve))
  const abort = () => stop(peer)
  signal?.addEventListener('abort', abort)
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const reply = await read({ ...params, peerRange: { sessionId: peer.sessionId, id } })
    if (
      !reply.ok ||
      !reply.result ||
      typeof reply.result !== 'object' ||
      !('peerDigest' in reply.result)
    ) {
      stop(peer)
      return reply
    }
    const { peerDigest, ...rest } = reply.result
    timer = setTimeout(abort, 4000)
    const data = await frame
    signal?.throwIfAborted()
    if (peer.client.getGeneration() !== peer.generation) {
      throw new Error('Connection changed')
    }
    const bytes = data && data.length <= 524288 ? decodeCanonicalBase64Bytes(data) : null
    if (
      !current(peer) ||
      !bytes ||
      !('bytesRead' in rest) ||
      bytes.length !== rest.bytesRead ||
      bytesToHex(sha256(bytes)) !== peerDigest
    ) {
      stop(peer)
      const retry = await read({ ...params, binaryReplyId: undefined })
      if (!retry.ok) {
        return retry
      }
      const chunk = retry.result
      const recovered =
        chunk &&
        typeof chunk === 'object' &&
        'contentBase64' in chunk &&
        typeof chunk.contentBase64 === 'string'
          ? decodeCanonicalBase64Bytes(chunk.contentBase64)
          : null
      if (!recovered || bytesToHex(sha256(recovered)) !== peerDigest) {
        throw new Error('File changed during download')
      }
      return retry
    }
    if (!peer.active) {
      peer.active = true
      publish()
    }
    return { ...reply, result: { ...rest, contentBase64: data } }
  } catch (error) {
    stop(peer)
    throw error
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', abort)
    peer.pending.delete(id)
    if (!peer.pending.size && peer.active) {
      peer.active = false
      publish()
    }
  }
}

export function connected(peer: Peer) {
  clearTimeout(peer.timer)
  peer.timer = setTimeout(() => stop(peer), 85000)
  peer.ready = true
}
