// The picture and length a chat's video or recording shows before anyone presses it.
import { useEffect, useState } from 'react'
import type { HostInstance } from 'react-native'
import { CHAT_FILE_COVER_CAPABILITY } from '../../../../src/shared/agent-session/capabilities/chat-file-capabilities'
import type { ChatFileCover } from '../../../../src/shared/chat-files/chat-file-cover'
import { PrioritySemaphore } from '../../../../src/shared/concurrency/priority-semaphore'
import { useClientState } from '../../query/host-mutation'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import { hostOffersChatFiles, readMobileChatFileCover } from './mobile-chat-file-client'
import { mobileChatFileKey } from './mobile-chat-file-edits'

const COVER_MAX_EDGE = 640
const KEPT_COVERS = 60
const NEAR = '128px 0px'
const reads = new PrioritySemaphore(2)
type Ask = {
  cover: Promise<ChatFileCover>
  waiting: number
  started: boolean
  stop: AbortController
}
const covers = new WeakMap<RpcClient, Map<string, Ask>>()

/** Read once per version, at most two at a time. One nobody waits for any more is never asked for. */
export function mobileChatFileCover(
  client: RpcClient,
  path: string,
  revision: number,
  signal: AbortSignal
): Promise<ChatFileCover> {
  let kept = covers.get(client)
  if (!kept) {
    kept = new Map()
    covers.set(client, kept)
  }
  const key = mobileChatFileKey(path, revision)
  const held = kept
  const ask = held.get(key) ?? startAsk(client, path)
  const forget = (): void => {
    if (held.get(key) === ask) {
      held.delete(key)
    }
  }
  if (!held.has(key)) {
    held.set(key, ask)
    ask.cover.catch(forget)
    const oldest = held.keys().next()
    if (held.size > KEPT_COVERS && !oldest.done) {
      held.delete(oldest.value)
    }
  }
  ask.waiting++
  const leave = (): void => {
    ask.waiting--
    if (ask.waiting === 0 && !ask.started) {
      forget()
      ask.stop.abort()
    }
  }
  if (signal.aborted) {
    leave()
  } else {
    signal.addEventListener('abort', leave, { once: true })
  }
  return ask.cover
}

function startAsk(client: RpcClient, path: string): Ask {
  const stop = new AbortController()
  const ask: Omit<Ask, 'cover'> = { waiting: 0, started: false, stop }
  return Object.assign(ask, {
    cover: askForCover(client, path, stop.signal, () => {
      ask.started = true
    })
  })
}

async function askForCover(
  client: RpcClient,
  path: string,
  signal: AbortSignal,
  onStart: () => void
): Promise<ChatFileCover> {
  if (!(await hostOffersChatFiles(client, CHAT_FILE_COVER_CAPABILITY))) {
    return {}
  }
  const release = await reads.acquire(0, signal)
  onStart()
  try {
    return await readMobileChatFileCover(client, path, COVER_MAX_EDGE)
  } finally {
    release()
  }
}

export function mobileChatFileCoverUri({ cover }: ChatFileCover): string | undefined {
  return cover && `data:${cover.mimeType};base64,${cover.contentBase64}`
}

/** Whether a view is on the screen or close to it. */
export function useNearScreen(node: HostInstance | null, watch: boolean): boolean {
  const [near, setNear] = useState(false)
  useEffect(() => {
    if (!watch || typeof Element === 'undefined' || !(node instanceof Element)) {
      return
    }
    // scrollMargin widens the transcript's own scroll area, which rootMargin leaves alone.
    const options: IntersectionObserverInit & { scrollMargin?: string } = {
      rootMargin: NEAR,
      scrollMargin: NEAR
    }
    const observer = new IntersectionObserver(
      (entries) => setNear(entries.at(-1)?.isIntersecting === true),
      options
    )
    observer.observe(node)
    return () => {
      observer.disconnect()
      setNear(false)
    }
  }, [node, watch])
  return near
}

/** Null until it is known: asked for while the card is near the screen. */
export function useMobileChatFileCover(
  client: RpcClient | null,
  path: string,
  revision: number,
  /** Give this to the card's outer view. */
  node: HostInstance | null
): ChatFileCover | null {
  const connected = useClientState(client) === 'connected'
  const key = mobileChatFileKey(path, revision)
  const [loaded, setLoaded] = useState<{ key: string; cover: ChatFileCover } | null>(null)
  const cover = loaded?.key === key ? loaded.cover : null
  const wanted = connected && cover === null
  const near = useNearScreen(node, wanted)
  useEffect(() => {
    if (!client || !wanted || !near) {
      return
    }
    const leaving = new AbortController()
    mobileChatFileCover(client, path, revision, leaving.signal).then(
      (read) => !leaving.signal.aborted && setLoaded({ key, cover: read }),
      () => {}
    )
    return () => leaving.abort()
  }, [client, key, near, path, revision, wanted])
  return cover
}
