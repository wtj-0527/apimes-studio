import { useEffect, useRef, useState, type RefObject } from 'react'
import { AppState, Text, View } from 'react-native'
import { MobileLoadErrorState } from '../../components/feedback/MobileStateView'
import {
  guardMediaPlayback,
  releaseMedia,
  startMedia
} from '../../../../src/shared/media-playback/media-playback-guard'
import { translate } from '../../i18n/mobile-i18n'
import { filePreviewStylesSheet } from '../preview/mobile-file-preview-styles'
import { useThemedStyles } from '../../theme/themed-styles'
import type { MobileProgressiveMediaStream } from './mobile-progressive-media-source'

export type MobileMediaPlaybackProps = {
  autoPlay?: boolean
  uri?: string
  stream?: MobileProgressiveMediaStream
  mimeType: string
  title: string
  onStreamFallback?: () => void
  onStreamError?: (message: string) => void
  onRetry?: () => void
  /** Drawn inside another view, which shows its own controls and its own failure. */
  inline?: {
    mediaRef: RefObject<HTMLMediaElement | null>
    /** Off for a recording, whose card draws them. */
    controls: boolean
    onMetadata: (media: HTMLMediaElement) => void
    onFailure: (message: string) => void
    /** The phone didn't let it start without another press. */
    onBlocked: () => void
    onPlayingChange?: (playing: boolean) => void
    onTime?: (media: HTMLMediaElement) => void
  }
}

const unsupportedCodecMessage = (recordingCard: boolean): string =>
  recordingCard
    ? translate(
        'chat.botFile.audioUnplayable',
        'This phone can’t play this recording. Download it to listen in another app.'
      )
    : translate(
        'files.fileMediaPreview.unsupportedCodec',
        'Unable to play this media file. Its codec may not be supported on this device.'
      )

export function MobileMediaPlayback({
  autoPlay = false,
  uri,
  stream,
  mimeType,
  title,
  onStreamFallback,
  onStreamError,
  onRetry,
  inline
}: MobileMediaPlaybackProps) {
  const styles = useThemedStyles(filePreviewStylesSheet)
  const mediaRef = useRef<HTMLMediaElement>(null)
  const detachRef = useRef<(() => void) | null>(null)
  const fallbackRef = useRef(onStreamFallback)
  const streamErrorRef = useRef(onStreamError)
  const failureRef = useRef(inline?.onFailure)
  const blockedRef = useRef(inline?.onBlocked)
  useEffect(() => {
    fallbackRef.current = onStreamFallback
    streamErrorRef.current = onStreamError
    failureRef.current = inline?.onFailure
    blockedRef.current = inline?.onBlocked
  }, [inline?.onBlocked, inline?.onFailure, onStreamError, onStreamFallback])
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      const media = mediaRef.current
      if (state === 'background' && media) {
        media.pause()
      }
    })
    return () => subscription.remove()
  }, [])
  const [failure, setFailure] = useState('')
  const isAudio = mimeType.startsWith('audio/')
  const recordingCard = isAudio && inline !== undefined
  // A 1ms media fragment nudges mobile WebViews to paint the first video frame before Play is tapped.
  const playbackSrc =
    !stream && uri ? (!isAudio && uri.startsWith('blob:') ? `${uri}#t=0.001` : uri) : ''
  useEffect(() => {
    const failWith = (message: string): void => {
      detachRef.current?.()
      detachRef.current = null
      setFailure((current) => current || message)
      failureRef.current?.(message)
    }
    const blockedMedia = (event: SecurityPolicyViolationEvent): void => {
      if (event.effectiveDirective === 'media-src') {
        failWith(
          translate(
            'files.fileMediaPreview.updateRequired',
            'Update APIMes Mobile to play media in this workspace'
          )
        )
      }
    }
    document.addEventListener('securitypolicyviolation', blockedMedia)
    const media = mediaRef.current
    const stopGuarding = media ? guardMediaPlayback(media) : undefined
    const play = (): void => {
      if (media && autoPlay && AppState.currentState !== 'background') {
        startMedia(media, () => blockedRef.current?.())
      }
    }
    if (stream && media) {
      const detach = stream.attach(media, {
        onFallback: () => {
          detachRef.current = null
          fallbackRef.current?.()
        },
        onError: (error) => {
          const message =
            error instanceof Error && error.message
              ? error.message
              : unsupportedCodecMessage(recordingCard)
          failWith(message)
          streamErrorRef.current?.(message)
        }
      })
      detachRef.current = detach
      play()
      return () => {
        stopGuarding?.()
        document.removeEventListener('securitypolicyviolation', blockedMedia)
        detachRef.current = null
        detach()
      }
    }
    // Never on the JSX element: React builds elements for renders it throws away, and an autoplaying
    // one sounds without ever being in the page.
    if (media && playbackSrc) {
      media.src = playbackSrc
      play()
    }
    return () => {
      stopGuarding?.()
      document.removeEventListener('securitypolicyviolation', blockedMedia)
      if (media) {
        releaseMedia(media)
      }
    }
  }, [autoPlay, playbackSrc, recordingCard, stream])
  if (failure && !inline) {
    return <MobileLoadErrorState error={failure} onRetry={onRetry} />
  }
  const props = {
    controls: inline?.controls ?? true,
    // The shell drops WebView downloads, so Chromium's Download menu item would do nothing.
    controlsList: 'nodownload',
    preload: 'metadata',
    'aria-label': title,
    ref: (element: HTMLMediaElement | null): void => {
      mediaRef.current = element
    },
    onError: (): void => {
      // Releasing the source also reports an error, on an element that has none.
      if (!mediaRef.current?.getAttribute('src')) {
        return
      }
      const shouldFallback =
        stream !== undefined && mediaRef.current !== null && mediaRef.current.readyState < 2
      detachRef.current?.()
      detachRef.current = null
      if (shouldFallback && fallbackRef.current) {
        fallbackRef.current()
        return
      }
      const message = unsupportedCodecMessage(recordingCard)
      setFailure((current) => current || message)
      failureRef.current?.(message)
      if (stream !== undefined) {
        streamErrorRef.current?.(message)
      }
    }
  }
  if (inline) {
    const { onMetadata, onPlayingChange, onTime } = inline
    const shared = {
      ...props,
      ref: (element: HTMLMediaElement | null) => {
        mediaRef.current = element
        inline.mediaRef.current = element
      },
      onLoadedMetadata: (event: { currentTarget: HTMLMediaElement }) =>
        onMetadata(event.currentTarget),
      onPlay: () => onPlayingChange?.(true),
      onPause: () => onPlayingChange?.(false),
      onTimeUpdate: ({ currentTarget }: { currentTarget: HTMLMediaElement }) => {
        // Releasing the source reports a last time of 0.
        if (currentTarget.getAttribute('src')) {
          onTime?.(currentTarget)
        }
      }
    }
    return isAudio ? (
      <audio {...shared} style={{ display: 'none' }} />
    ) : (
      <video
        {...shared}
        playsInline
        style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }}
      />
    )
  }
  if (isAudio) {
    return (
      <View style={styles.audioStage}>
        {title ? (
          <Text style={styles.audioTitle} numberOfLines={2}>
            {title}
          </Text>
        ) : null}
        <audio {...props} style={{ width: '100%' }} />
      </View>
    )
  }
  return (
    <View style={styles.videoStage}>
      <video
        {...props}
        playsInline
        style={{ width: '100%', maxHeight: '100%', objectFit: 'contain' }}
      />
    </View>
  )
}
