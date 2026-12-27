import { useEffect, type RefObject } from 'react'
import {
  type EditorTabViewStateOwner,
  mediaPlaybackStateCache,
  mediaVolumePreference,
  setWithLRU
} from '@/components/editor/model-lifetime/retention/editor-view-state-cache'
import {
  guardMediaPlayback,
  releaseMedia
} from '../../../../../shared/media-playback/media-playback-guard'

/**
 * Plays `src` on the mounted element, with the shared volume and the clip's last position.
 * Never put `src` or `autoPlay` on the JSX element: React builds elements for renders it then
 * throws away, and an autoplaying one sounds without ever being in the page.
 */
export function useMediaPlayback({
  mediaRef,
  src,
  autoPlay = false,
  playbackCacheKey = null,
  viewStateOwner,
  onPlayingChange
}: {
  mediaRef: RefObject<HTMLMediaElement | null>
  src: string | null
  autoPlay?: boolean
  playbackCacheKey?: string | null
  viewStateOwner?: EditorTabViewStateOwner
  /** Must be stable. */
  onPlayingChange: (playing: boolean) => void
}): void {
  useEffect(() => {
    const media = mediaRef.current
    if (!media || !src) {
      return
    }
    const syncPlaying = (): void => onPlayingChange(!media.paused && !media.ended)
    let lastSyncedVolume = { ...mediaVolumePreference }
    media.volume = lastSyncedVolume.volume
    media.muted = lastSyncedVolume.muted
    const saveVolume = (): void => {
      lastSyncedVolume = { volume: media.volume, muted: media.muted }
      Object.assign(mediaVolumePreference, lastSyncedVolume)
    }
    // Loading a source resets playbackRate to defaultPlaybackRate, so speed is restored with position.
    const restorePlayback = (): void => {
      const saved = playbackCacheKey ? mediaPlaybackStateCache.get(playbackCacheKey) : undefined
      if (!saved) {
        return
      }
      media.playbackRate = saved.playbackRate
      // Unfinalized recordings such as screen-captured WebM report Infinity and cannot seek reliably.
      if (Number.isFinite(media.duration)) {
        media.currentTime = Math.min(saved.currentTime, media.duration)
      }
    }
    const stopGuarding = guardMediaPlayback(media)
    media.addEventListener('volumechange', saveVolume)
    media.addEventListener('loadedmetadata', restorePlayback, { once: true })
    media.addEventListener('play', syncPlaying)
    media.addEventListener('playing', syncPlaying)
    media.addEventListener('pause', syncPlaying)
    media.addEventListener('ended', syncPlaying)
    media.src = src
    if (autoPlay) {
      void media.play().catch(() => undefined)
    }
    return () => {
      media.removeEventListener('volumechange', saveVolume)
      media.removeEventListener('loadedmetadata', restorePlayback)
      media.removeEventListener('play', syncPlaying)
      media.removeEventListener('playing', syncPlaying)
      media.removeEventListener('pause', syncPlaying)
      media.removeEventListener('ended', syncPlaying)
      stopGuarding()
      onPlayingChange(false)
      // volumechange is queued, so a change made right before leaving may not have fired yet.
      if (media.volume !== lastSyncedVolume.volume || media.muted !== lastSyncedVolume.muted) {
        saveVolume()
      }
      // NaN duration means metadata never loaded, so currentTime and playbackRate are still defaults.
      if (playbackCacheKey && !Number.isNaN(media.duration)) {
        setWithLRU(
          mediaPlaybackStateCache,
          playbackCacheKey,
          {
            currentTime: media.ended ? 0 : media.currentTime,
            playbackRate: media.playbackRate
          },
          undefined,
          viewStateOwner
        )
      }
      releaseMedia(media)
    }
  }, [mediaRef, src, autoPlay, playbackCacheKey, viewStateOwner, onPlayingChange])
}
