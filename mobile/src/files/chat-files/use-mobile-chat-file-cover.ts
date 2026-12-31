// The picture and length a chat's video or recording shows before anyone presses it.
import { useEffect, useState } from 'react'
import type { HostInstance } from 'react-native'
import { CHAT_FILE_COVER_CAPABILITY } from '../../../../src/shared/chat-files/chat-file-capabilities'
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
const covers = new WeakMap<RpcClient, Map<string, Promise<ChatFileCover>>>()

/** Read once per version; at most two at a time. */
export function mobileChatFileCover(
  client: RpcClient,
  path: string,
  revision: number
): Promise<ChatFileCover> {
  let kept = covers.get(client)
  if (!kept) {
    kept = new Map()
    covers.set(client, kept)
  }
  const key = mobileChatFileKey(path, revision)
  const known = kept.get(key)
  if (known) {
    return known
  }
  const held = kept
  const cover = askForCover(client, path)
  held.set(key, cover)
  cover.catch(() => held.delete(key))
  const oldest = held.keys().next()
  if (held.size > KEPT_COVERS && !oldest.done) {
    held.delete(oldest.value)
  }
  return cover
}

async function askForCover(client: RpcClient, path: string): Promise<ChatFileCover> {
  if (!(await hostOffersChatFiles(client, CHAT_FILE_COVER_CAPABILITY))) {
    return {}
  }
  const release = await reads.acquire(0)
  try {
    return await readMobileChatFileCover(client, path, COVER_MAX_EDGE)
  } finally {
    release()
  }
}

export function mobileChatFileCoverUri({ cover }: ChatFileCover): string | undefined {
  return cover && `data:${cover.mimeType};base64,${cover.contentBase64}`
}

/** Null until it is known: asked for once the card comes near the screen. */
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
  useEffect(() => {
    if (!client || !wanted || typeof Element === 'undefined' || !(node instanceof Element)) {
      return
    }
    let live = true
    // scrollMargin widens the transcript's own scroll area, which rootMargin leaves alone.
    const options: IntersectionObserverInit & { scrollMargin?: string } = {
      rootMargin: NEAR,
      scrollMargin: NEAR
    }
    const observer = new IntersectionObserver((entries) => {
      if (!entries.at(-1)?.isIntersecting) {
        return
      }
      observer.disconnect()
      mobileChatFileCover(client, path, revision).then(
        (read) => live && setLoaded({ key, cover: read }),
        () => {}
      )
    }, options)
    observer.observe(node)
    return () => {
      live = false
      observer.disconnect()
    }
  }, [client, key, node, path, revision, wanted])
  return cover
}
