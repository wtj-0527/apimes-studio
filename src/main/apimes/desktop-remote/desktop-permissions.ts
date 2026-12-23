import { relaySockets } from './desktop-video'
export function deniedDesktopRequest(
  id: string,
  request: { method: string; executionHost?: unknown },
  ws?: object
) {
  return (
    id.startsWith('desktop:') &&
    (request.executionHost !== undefined ||
      request.method.startsWith('pairing.') ||
      (ws &&
        relaySockets.has(ws) &&
        /^files\.(readDocPreview|readPreview|readTerminalArtifactPreview|writeBase64|readChunk|copy|upload|download)/.test(
          request.method
        )))
  )
}
