import { SHARE_DIRECT_CAPABILITY } from '../../../apimes/link-path/share-path'
import { SharePathClient, type ShareDirect } from '../../../apimes/link-path/share-path-client'
import { RelayE2eeLink, type RelayE2eeLinkOptions } from './relay-e2ee-link'

export type ShareDirectLink = Pick<
  RelayE2eeLink,
  'sendText' | 'sendBinary' | 'backlogBytes' | 'getTranscriptHashB64' | 'close'
> & { retire?: (id: string) => void }

/**
 * A relay link that also moves to a direct route while its host offers one. Its user sees one link:
 * it closes when the relay does, and moving between routes shows nowhere.
 */
export function openShareLink(
  options: RelayE2eeLinkOptions,
  direct: ShareDirect | undefined
): ShareDirectLink {
  if (!direct || options.authCredential.kind !== 'device-key') {
    return new RelayE2eeLink(options)
  }
  const end = (error: Error) => {
    link.close()
    path.close()
    options.onError(error)
  }
  const link = new RelayE2eeLink({
    ...options,
    clientCapabilities: [...(options.clientCapabilities ?? []), SHARE_DIRECT_CAPABILITY],
    onText: (text) => {
      if (!path.receive(text)) {
        options.onText(text)
      }
    },
    onError: end
  })
  const path = new SharePathClient({
    platform: options.platform,
    hostPublicKeyB64: options.desktopPublicKeyB64,
    credential: options.authCredential,
    relay: {
      send: (text) => link.sendText(text),
      transcript: () => link.getTranscriptHashB64(),
      queued: () => link.backlogBytes()
    },
    direct,
    onBytes: options.onBytes,
    deliver: (body) => (typeof body === 'string' ? options.onText(body) : options.onBinary(body)),
    fail: end
  })
  return {
    sendText: (text) => path.send(text) ?? link.sendText(text),
    sendBinary: (bytes) => path.send(bytes) ?? link.sendBinary(bytes),
    backlogBytes: () => link.backlogBytes() + path.backlogBytes,
    getTranscriptHashB64: () => link.getTranscriptHashB64(),
    retire: (id) => path.retire(id),
    close: () => {
      path.close()
      link.close()
    }
  }
}
