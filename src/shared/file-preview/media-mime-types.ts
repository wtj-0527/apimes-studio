export const MEDIA_FILE_MIME_TYPES: Record<string, string> = {
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.ogg': 'audio/ogg',
  '.oga': 'audio/ogg',
  '.flac': 'audio/flac',
  '.opus': 'audio/ogg',
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm'
}

/** Whether a file plays as video or audio, by its extension. */
export function mediaFileKind(path: string): 'video' | 'audio' | null {
  const type = MEDIA_FILE_MIME_TYPES[/\.[^.\\/]*$/.exec(path)?.[0].toLowerCase() ?? '']
  return type ? (type.startsWith('video/') ? 'video' : 'audio') : null
}

// Chromium/Android WebViews reject video/quicktime blobs even when a .mov carries H.264/AAC.
export function playableBrowserMediaMimeType(mimeType: string): string {
  if (mimeType !== 'video/quicktime' || typeof document === 'undefined') {
    return mimeType
  }
  const probe = document.createElement('video')
  if (typeof probe.canPlayType !== 'function') {
    return mimeType
  }
  return probe.canPlayType('video/quicktime') === '' && probe.canPlayType('video/mp4') !== ''
    ? 'video/mp4'
    : mimeType
}
