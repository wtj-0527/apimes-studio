import { useState } from 'react'
import { useFileSharer } from '../../platform/file-sharing/file-sharer'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import { startMobileBotFileDownload } from '../attachments/mobile-bot-file-downloads'
import { storeMobileChatFileCopy } from './mobile-chat-file-client'
import { mobileChatFileFailure } from './mobile-chat-file-failure'

/** Why no copy reached the phone: its computer is full or away, the phone couldn't save it, or
 *  something that doesn't say where it went wrong. */
export type MobileChatFileCopyFailure = 'disk' | 'offline' | 'phone' | 'other'

type CopyState =
  | { state: 'idle' }
  | { state: 'storing' }
  | { state: 'stored'; path: string }
  | { state: 'failed'; reason: MobileChatFileCopyFailure }

/** Downloads the text on the screen as a file of its own, by way of the chat's computer. */
export function useMobileChatFileCopy(client: RpcClient | null, path: string) {
  const sharer = useFileSharer()
  const [copy, setCopy] = useState<CopyState>({ state: 'idle' })
  const connected = (): boolean => client?.getState() === 'connected'
  const download = async (text: string): Promise<void> => {
    if (!sharer) {
      return
    }
    if (!client || !connected()) {
      setCopy({ state: 'failed', reason: 'offline' })
      return
    }
    setCopy({ state: 'storing' })
    try {
      const stored = await storeMobileChatFileCopy(client, path, new TextEncoder().encode(text))
      startMobileBotFileDownload(sharer, stored)
      setCopy({ state: 'stored', path: stored })
    } catch (error) {
      const failure = mobileChatFileFailure(error)
      const away = !connected() || failure.state === 'offline'
      const full = failure.state === 'failed' && failure.reason === 'disk'
      setCopy({ state: 'failed', reason: away ? 'offline' : full ? 'disk' : 'other' })
    }
  }
  return { copy, sharer, download }
}

export type MobileChatFileCopy = ReturnType<typeof useMobileChatFileCopy>
