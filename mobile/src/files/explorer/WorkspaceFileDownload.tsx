import { createContext, useContext, useEffect, useState } from 'react'
import { Pressable, StyleSheet, Text, View, type HostInstance, type ViewProps } from 'react-native'
import Svg, { Circle } from 'react-native-svg'
import { Check, Download, FolderOpen, Play, X } from '../../components/icons/app-icons'
import { useMobileTranslation, useMobileUiLocale } from '../../i18n/use-mobile-translation'
import { useFileSharer } from '../../platform/file-sharing/file-sharer'
import { FileShareRefusedError } from '../../platform/file-sharing/file-sharer-contract'
import { triggerSelection } from '../../platform/haptics/haptics'
import { pressedStyle, radii, spacing, type } from '../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import { formatPreviewByteLength } from '../preview/mobile-file-preview-response'
import { useHostDisplay } from '../../host-descriptors/use-host-display'
import { useHostProfile } from '../../host-catalog/use-host-profile'
import { useFolderActionLabel } from '../attachments/use-folder-action-label'
import {
  cancelWorkspaceFileDownload,
  dismissWorkspaceFileDownload,
  openWorkspaceFolder,
  startWorkspaceFileDownload,
  useWorkspaceFileDownload,
  workspaceFileKey
} from './workspace-file-downloads'

const RING_SIZE = 24
const RING_RADIUS = 10
const RING_LENGTH = 2 * Math.PI * RING_RADIUS
const HIT_SLOP = { top: 10, bottom: 10, left: 10, right: 10 } as const

/** The workspace whose files the download buttons under it keep. */
export const WorkspaceFileDownloadScope = createContext<string | null>(null)

/** A file's download control: the icon, its progress ring while downloading (tap to stop), then a tick. */
export function WorkspaceFileDownloadButton(props: {
  relativePath: string
  name: string
  /** Outside a files view, the workspace the file is in. */
  worktreeId?: string
}) {
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const sharer = useFileSharer()
  const folderLabel = useFolderActionLabel(sharer)
  const download = useWorkspaceFileDownload()
  const scoped = useContext(WorkspaceFileDownloadScope)
  const worktreeId = props.worktreeId ?? scoped
  const [node, setNode] = useState<HostInstance | null>(null)
  const [restored, setRestored] = useState<{ key: string; done: boolean }>()
  const { relativePath } = props
  const mine = !!worktreeId && download?.key === workspaceFileKey(worktreeId, relativePath)
  useEffect(() => {
    if (!sharer?.status || !worktreeId || mine || !node) {
      return
    }
    let visibilityRevision = 0
    let disposed = false
    const target = { worktreeId, relativePath }
    const status = sharer.status
    let timer: ReturnType<typeof setTimeout> | undefined
    async function check() {
      const revision = visibilityRevision
      const sample = await status(target)
      if (disposed || revision !== visibilityRevision) {
        return
      }
      const pending = sample?.state && sample.state !== 'done'
      setRestored(
        sample?.state
          ? { key: workspaceFileKey(target.worktreeId, target.relativePath), done: !pending }
          : undefined
      )
      if (pending) {
        timer = setTimeout(() => {
          void check().catch(() => {})
        }, 1500)
      }
    }
    // FlatList mounts several screens ahead of the viewport.
    let observer: IntersectionObserver | undefined
    if (typeof IntersectionObserver === 'function' && node instanceof Element) {
      observer = new IntersectionObserver((entries) => {
        visibilityRevision++
        clearTimeout(timer)
        if (!disposed && entries.at(-1)?.isIntersecting) {
          void check().catch(() => {})
        }
      })
      observer.observe(node)
    } else {
      void check().catch(() => {})
    }
    return () => {
      disposed = true
      observer?.disconnect()
      clearTimeout(timer)
    }
  }, [sharer, worktreeId, relativePath, mine, node])
  // An older phone app can't keep files, so the row offers nothing.
  if (!sharer || !worktreeId) {
    return null
  }
  const running = download?.state.status === 'running'
  const saved =
    !mine && restored?.key === workspaceFileKey(worktreeId, relativePath) ? restored : undefined
  if (
    (saved && !saved.done) ||
    (mine && download?.state.status === 'running' && download.state.phase === 'paused')
  ) {
    return (
      <View ref={setNode} style={styles.actions}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('downloads.resume', 'Resume')}
          style={styles.ring}
          disabled={running && !mine}
          onPress={() => {
            setRestored(undefined)
            startWorkspaceFileDownload(sharer, { worktreeId, relativePath, name: props.name })
          }}
        >
          <Play size={18} color={colors.textPrimary} />
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('common.cancel', 'Cancel')}
          style={styles.ring}
          onPress={() => {
            setRestored(undefined)
            if (mine) {
              cancelWorkspaceFileDownload()
            } else {
              sharer.cancel({ worktreeId, relativePath })
            }
          }}
        >
          <X size={18} color={colors.textPrimary} />
        </Pressable>
      </View>
    )
  }
  if (mine && download?.state.status === 'running') {
    const percent = download.state.progress?.percent ?? 0
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('files.download.cancel', 'Stop downloading {{name}}', {
          name: props.name
        })}
        hitSlop={HIT_SLOP}
        onPress={cancelWorkspaceFileDownload}
        style={({ pressed }) => [styles.ring, pressed && pressedStyle]}
      >
        <Svg width={RING_SIZE} height={RING_SIZE} style={styles.ringTrack}>
          <Circle
            cx={RING_SIZE / 2}
            cy={RING_SIZE / 2}
            r={RING_RADIUS}
            stroke={colors.translucentFill}
            strokeWidth={2.5}
            fill="none"
          />
          <Circle
            cx={RING_SIZE / 2}
            cy={RING_SIZE / 2}
            r={RING_RADIUS}
            stroke={colors.textPrimary}
            strokeWidth={2.5}
            strokeLinecap="round"
            strokeDasharray={`${(RING_LENGTH * percent) / 100} ${RING_LENGTH}`}
            fill="none"
          />
        </Svg>
        <X size={11} color={colors.textPrimary} strokeWidth={2.6} />
      </Pressable>
    )
  }
  const done = saved?.done || (mine && download?.state.status === 'done')
  return (
    <View ref={setNode} style={styles.actions}>
      {done && sharer.open ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={folderLabel}
          style={styles.ring}
          disabled={running}
          onPress={() =>
            void openWorkspaceFolder(sharer, { worktreeId, relativePath, name: props.name })
          }
        >
          <FolderOpen size={18} color={colors.textPrimary} />
        </Pressable>
      ) : null}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('files.download.file', 'Download {{name}}', { name: props.name })}
        accessibilityState={{ disabled: running }}
        disabled={running}
        hitSlop={HIT_SLOP}
        onPress={() => {
          triggerSelection()
          startWorkspaceFileDownload(sharer, {
            worktreeId,
            relativePath: props.relativePath,
            name: props.name
          })
        }}
        style={({ pressed }) => [styles.ring, pressed && pressedStyle, running && styles.idle]}
      >
        {done && !sharer.open ? (
          <Check size={18} color={colors.statusGreen} />
        ) : (
          <Download size={18} color={colors.textPrimary} />
        )}
      </Pressable>
    </View>
  )
}

/** The download in progress, floating over Files or a preview: percent, bar, size and speed, then the outcome. */
export function WorkspaceFileDownloadCard(props: { bottomInset: number }) {
  const t = useMobileTranslation()
  const sharer = useFileSharer()
  const locale = useMobileUiLocale()
  const card = useThemedStyles(cardStylesSheet)
  const folderLabel = useFolderActionLabel(sharer)
  const download = useWorkspaceFileDownload()
  if (!download) {
    return null
  }
  const { state } = download
  const size = (bytes: number) => formatPreviewByteLength(bytes, t, locale)
  const progress = state.status === 'running' ? state.progress : undefined
  const percent = progress?.percent ?? 0
  const failure = state.status === 'failed' ? state.error : null
  const headline =
    state.status === 'running'
      ? state.phase === 'paused'
        ? t('downloads.paused', 'Paused')
        : `${t('chat.attachmentPreview.downloading', 'Downloading')} ${percent}%`
      : state.status === 'done'
        ? t('chat.attachmentPreview.downloaded', 'Download complete')
        : state.status === 'cancelled'
          ? t('chat.attachmentPreview.cancelled', 'Download cancelled')
          : failure instanceof FileShareRefusedError
            ? failure.message
            : t(
                'chat.attachmentPreview.saveFailed',
                'File not saved. Check the connection, free space and the computer’s file limit, then retry from the start.'
              )
  const running = state.status === 'running'
  return (
    <View
      style={[card.card, { bottom: props.bottomInset + spacing.md }]}
      accessibilityLiveRegion="polite"
    >
      <View style={card.head}>
        <Text style={card.name} numberOfLines={1}>
          {download.name}
        </Text>
        <Pressable
          accessibilityRole="button"
          hitSlop={HIT_SLOP}
          onPress={running ? cancelWorkspaceFileDownload : dismissWorkspaceFileDownload}
          style={({ pressed }) => pressed && pressedStyle}
        >
          <Text style={card.action}>
            {running ? t('common.cancel', 'Cancel') : t('common.done', 'Done')}
          </Text>
        </Pressable>
      </View>
      <Text style={card.headline}>{headline}</Text>
      {state.status === 'done' && sharer?.open ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => void openWorkspaceFolder(sharer, download)}
        >
          <Text style={card.action}>{folderLabel}</Text>
        </Pressable>
      ) : null}
      {running ? (
        <>
          <View style={card.track}>
            <View style={[card.fill, { width: `${percent}%` }]} />
          </View>
          {progress ? (
            <Text style={card.meta}>
              {size(progress.bytes)} / {size(progress.total)} ·{' '}
              {t('chat.attachmentPreview.speed', '{{size}}/s', { size: size(progress.speed) })}
            </Text>
          ) : null}
        </>
      ) : null}
    </View>
  )
}

/** A workspace's files view: its download buttons, and the card for the file being downloaded. */
export function WorkspaceFileDownloads({
  worktreeId,
  bottomInset,
  children,
  ...view
}: ViewProps & { worktreeId: string; bottomInset: number }) {
  return (
    <WorkspaceFileDownloadScope value={worktreeId}>
      <View {...view}>
        {children}
        <WorkspaceFileDownloadCard bottomInset={bottomInset} />
      </View>
    </WorkspaceFileDownloadScope>
  )
}

/** "Computer › workspace": the path starts at the computer, so it is plain which one the files are on. */
export function useComputerPlace(hostId: string, place: string): string {
  const computer = useHostDisplay(useHostProfile(hostId)).title
  return computer ? `${computer} › ${place}` : place
}

const styles = StyleSheet.create({
  actions: { flexDirection: 'row', gap: spacing.md },
  ring: { width: RING_SIZE, height: RING_SIZE, alignItems: 'center', justifyContent: 'center' },
  ringTrack: { position: 'absolute', transform: [{ rotate: '-90deg' }] },
  idle: { opacity: 0.4 }
})

const cardStylesSheet = themedStyleSheet((colors) => ({
  card: {
    position: 'absolute',
    left: spacing.md,
    right: spacing.md,
    padding: spacing.lg,
    gap: spacing.xs,
    borderRadius: radii.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.floatingCardBorder,
    backgroundColor: colors.sheetGroup
  },
  head: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  name: { ...type.rowTitle, fontWeight: '600', color: colors.textPrimary, flex: 1 },
  action: { ...type.buttonCompact, color: colors.accentBlue },
  headline: { ...type.rowSubtitle, color: colors.textSecondary },
  track: {
    height: 6,
    borderRadius: radii.pill,
    backgroundColor: colors.translucentFill,
    overflow: 'hidden',
    marginTop: spacing.xs
  },
  fill: { height: '100%', borderRadius: radii.pill, backgroundColor: colors.textSecondary },
  meta: { ...type.meta, color: colors.textMuted }
}))
