import { useEffect, useRef, useState } from 'react'
import { Pause, Play } from 'lucide-react'
import { useMediaPlayback } from '@/components/editor/document-media/use-media-playback'
import { Button } from '@/components/ui/button'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { Slider } from '@/components/ui/slider'
import { TransferLine } from '@/components/transfer-progress/TransferLine'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { chatFileEnvironmentId } from '@/runtime/files/chat-files/chat-file-client'
import { mediaClock } from '#shared/media-playback/media-clock'
import type { RuntimeClientTarget } from '#shared/remote-runtime/host-catalog/runtime-client-target'
import { ChatFileName } from './ChatFileName'
import {
  diagnoseInlineVideo,
  useInlineVideoSource,
  type InlineVideoProblem
} from './use-inline-video-source'

/** A recording played on its card: Play, then where it is. One on another computer is read once pressed. */
export function NativeChatInlineAudio({
  path,
  target,
  name,
  visible,
  meta,
  size,
  failed,
  action,
  onProblem
}: {
  path: string
  target: RuntimeClientTarget
  name: string
  /** False while this chat is mounted but not shown. */
  visible: boolean
  /** A save under way or done, an edit, or the size. */
  meta: React.ReactNode
  /** Set while the size alone is under the name, where an unread file says what pressing does. */
  size: string | null
  failed: boolean
  action: React.ReactNode
  /** Must be stable. */
  onProblem: (problem: InlineVideoProblem) => void
}): React.JSX.Element {
  const t = useTranslate()
  const mediaRef = useRef<HTMLAudioElement>(null)
  const startRef = useRef(false)
  const [wanted, setWanted] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [time, setTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const { src, progress } = useInlineVideoSource({ path, target, kind: 'audio', wanted, onProblem })
  useMediaPlayback({
    mediaRef,
    src,
    playbackCacheKey: `chat-audio:${JSON.stringify([path, target])}`,
    onPlayingChange: setPlaying
  })
  useEffect(() => {
    // Play was pressed before there was anything to play.
    if (src && startRef.current) {
      void mediaRef.current?.play().catch(() => undefined)
    }
  }, [src])
  useEffect(() => {
    if (!visible) {
      startRef.current = false
    }
  }, [visible])
  const waiting = wanted && !src
  const showsBar = wanted || chatFileEnvironmentId(target) === null
  const label = playing
    ? t('components.native-chat.notes.pause', 'Pause')
    : t('components.native-chat.notes.play', 'Play')
  const toggle = (): void => {
    const media = mediaRef.current
    if (playing) {
      media?.pause()
      return
    }
    startRef.current = true
    setWanted(true)
    if (src) {
      void media?.play().catch(() => undefined)
    }
  }
  return (
    <div
      data-testid="chat-inline-audio"
      className={cn(
        'flex w-[min(20rem,100%)] flex-col gap-1 rounded-lg border p-2',
        failed ? 'border-destructive/70' : 'border-chat-code-border'
      )}
    >
      <audio
        ref={mediaRef}
        preload="metadata"
        className="hidden"
        onTimeUpdate={({ currentTarget }) => setTime(currentTarget.currentTime)}
        onSeeked={({ currentTarget }) => setTime(currentTarget.currentTime)}
        onDurationChange={({ currentTarget }) =>
          setDuration(Number.isFinite(currentTarget.duration) ? currentTarget.duration : 0)
        }
        onError={() => {
          // Releasing the source also reports an error, on an element that has none.
          if (mediaRef.current?.getAttribute('src')) {
            void diagnoseInlineVideo(path, target).then(onProblem)
          }
        }}
      />
      <div className="flex min-w-0 items-center gap-2.5">
        <Button
          size="icon-round"
          className="shrink-0"
          disabled={waiting}
          aria-label={`${label}: ${name}`}
          onClick={toggle}
        >
          {waiting ? (
            <LoadingSpinner className="size-3.5" />
          ) : playing ? (
            <Pause className="size-3.5 fill-current" />
          ) : (
            <Play className="ml-0.5 size-3.5 fill-current" />
          )}
        </Button>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="text-sm text-chat-foreground">
            <ChatFileName name={name} />
          </span>
          <span
            className={cn(
              'text-xs tabular-nums',
              failed ? 'text-destructive' : 'text-chat-foreground-faint'
            )}
            aria-live="polite"
          >
            {!showsBar && size !== null ? (
              // What doesn't fit wraps out of sight whole, never cut mid-word.
              <span className="flex h-[1lh] flex-wrap gap-x-1 overflow-hidden">
                <span>{size}</span>
                <span>{`· ${t('components.native-chat.botFile.clickToPlay', 'Click to play')}`}</span>
              </span>
            ) : (
              <span className="block truncate">
                {waiting && progress && (progress.total > 0 || progress.bytes > 0) ? (
                  <TransferLine bytes={progress.bytes} total={progress.total} />
                ) : (
                  meta
                )}
              </span>
            )}
          </span>
        </span>
        {action}
      </div>
      {showsBar ? (
        <div className="flex items-center gap-2.5 px-1.5 pb-0.5 text-xs text-chat-foreground-faint tabular-nums">
          <span>{mediaClock(time)}</span>
          <Slider
            className="min-w-0 flex-1"
            min={0}
            max={duration || 1}
            step={duration > 0 && duration < 20 ? 0.1 : 1}
            value={[Math.min(time, duration || 1)]}
            disabled={duration === 0}
            thumbLabels={[t('components.native-chat.botFile.seek', 'Playback position')]}
            thumbValueLabels={[`${mediaClock(time)} / ${mediaClock(duration)}`]}
            onValueChange={([to]) => {
              if (mediaRef.current && to !== undefined) {
                mediaRef.current.currentTime = to
                setTime(to)
              }
            }}
          />
          <span>{duration > 0 ? mediaClock(duration) : '–:––'}</span>
        </div>
      ) : null}
    </div>
  )
}
