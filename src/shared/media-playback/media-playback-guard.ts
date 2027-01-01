let sounding: HTMLMediaElement | null = null

function isDetachedView(media: HTMLMediaElement): boolean {
  return (
    document.fullscreenElement === media ||
    document.pictureInPictureElement === media ||
    Reflect.get(media, 'webkitDisplayingFullscreen') === true
  )
}

/**
 * Keeps one player sounding at a time, and a video only while it can be seen: it pauses when its
 * tab, chat or window is hidden and doesn't resume by itself. Audio files keep playing unseen.
 */
export function guardMediaPlayback(media: HTMLMediaElement): () => void {
  const onPlay = (): void => {
    if (sounding !== media) {
      sounding?.pause()
      sounding = media
    }
  }
  const onVisibility = (): void => {
    if (document.visibilityState === 'hidden' && document.pictureInPictureElement !== media) {
      media.pause()
    }
  }
  media.addEventListener('play', onPlay)
  const isVideo = media.tagName === 'VIDEO'
  const seen =
    isVideo && typeof IntersectionObserver === 'function'
      ? new IntersectionObserver((entries) => {
          if (entries.at(-1)?.isIntersecting === false && !isDetachedView(media)) {
            media.pause()
          }
        })
      : null
  seen?.observe(media)
  if (isVideo) {
    document.addEventListener('visibilitychange', onVisibility)
  }
  return () => {
    media.removeEventListener('play', onPlay)
    document.removeEventListener('visibilitychange', onVisibility)
    seen?.disconnect()
    if (sounding === media) {
      sounding = null
    }
  }
}

/** Starts a player. `onBlocked`: the phone refused; a start cut off by a pause or a new source is none. */
export function startMedia(media: HTMLMediaElement, onBlocked?: () => void): void {
  void media.play().catch((error: unknown) => {
    if (error instanceof DOMException && error.name === 'NotAllowedError') {
      onBlocked?.()
    }
  })
}

/** Stops a player for good: without its source it holds no decoder and can't sound again. */
export function releaseMedia(media: HTMLMediaElement): void {
  media.pause()
  media.removeAttribute('src')
  media.load()
}
