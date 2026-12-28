import { createElement, useContext, useEffect, useState } from 'react'
import { Pressable, Text, View } from 'react-native'
import { useMobileNativeChatOpenFile } from '../../links/mobile-native-chat-open-file-context'
import { attachmentKind } from '../../../../files/attachments/attachment-download'
import {
  Download,
  Eye,
  FolderOpen,
  Play,
  RotateCw,
  X
} from '../../../../components/icons/app-icons'
import type { Translate } from '../../../../i18n/mobile-i18n'
import type { SupportedUiLocale } from '../../../../../../src/shared/i18n/ui-locale'
import { useMobileTranslation, useMobileUiLocale } from '../../../../i18n/use-mobile-translation'
import { useFileSharer } from '../../../../platform/file-sharing/file-sharer'
import { FileShareRefusedError } from '../../../../platform/file-sharing/file-sharer-contract'
import { formatPreviewByteLength } from '../../../../files/preview/mobile-file-preview-response'
import {
  formatDownloadAmount,
  formatDownloadSpeed
} from '../../../../../../src/shared/attachment-text/download-progress'
import { mobileFileTypeIcon } from '../../../../files/attachments/mobile-file-type-icon'
import {
  cancelMobileBotFileDownload,
  mobileBotFileSize,
  startMobileBotFileDownload,
  type MobileBotFileState
} from '../../../../files/attachments/mobile-bot-file-downloads'
import { useSavedFileOpener } from '../../../../files/attachments/SavedFileActions'
import { useDocumentCardOpen } from '../../../../files/attachments/use-document-card-open'
import { useOpenOnceSaved } from '../../../../files/attachments/use-open-once-saved'
import { MobileInlineVideo } from './MobileInlineVideo'
import { MobileBotCardHostContext } from '../bot-cards/mobile-bot-card-host'
import {
  chatFileBaseName,
  chatFileTypeLabel,
  splitChatFileName
} from '../../../../../../src/shared/native-chat/attachments/chat-file-name'
import { pressedStyle } from '../../../../theme/mobile-theme'
import { useThemedStyles } from '../../../../theme/themed-styles'
import { stylesSheet } from './mobile-bot-file-card-styles'
import { useMobileColors } from '../../../../theme/use-mobile-color-scheme'

/** A file's download state and what its buttons do. */
function useBotFileControls(path: string) {
  const t = useMobileTranslation()
  const locale = useMobileUiLocale()
  const sharer = useFileSharer()
  const client = useContext(MobileBotCardHostContext)?.client ?? null
  const { state, saved, note: openNote, clearNote } = useSavedFileOpener(path, sharer)
  const [size, setSize] = useState<number | null>(null)
  useEffect(() => {
    let live = true
    void mobileBotFileSize(client, path).then((bytes) => live && bytes !== null && setSize(bytes))
    return () => {
      live = false
    }
  }, [client, path])
  const name = chatFileBaseName(path)
  const running = state.status === 'running'
  const paused = running && state.phase === 'paused'
  const failed = state.status === 'failed'
  const start = sharer
    ? () => {
        clearNote()
        startMobileBotFileDownload(sharer, path)
      }
    : null
  const openOnceSaved = useOpenOnceSaved(state.status, saved?.open)
  const cancel = () => cancelMobileBotFileDownload(path, sharer)
  // An iPhone saves through the share sheet, which never says where, so it offers the save again.
  const action = saved
    ? { Icon: FolderOpen, label: saved.folderLabel, run: saved.openFolder }
    : running && !paused
      ? { Icon: X, label: t('chat.botFile.cancel', 'Cancel download'), run: cancel }
      : !start
        ? null
        : {
            Icon: paused ? Play : failed ? RotateCw : Download,
            label: paused
              ? t('downloads.resume', 'Resume')
              : failed
                ? t('chat.botFile.retry', 'Retry download')
                : t('chat.botFile.download', 'Download'),
            run: start
          }
  return {
    client,
    name,
    running,
    paused,
    failed,
    percent: running ? (state.progress?.percent ?? 0) : 0,
    openNote,
    caption:
      state.status === 'done' && openNote
        ? openNote
        : mobileBotFileMeta(state, size, name, !sharer, t, locale),
    action,
    saved,
    // For a file with no preview: saved, then opened; an iPhone's share sheet is its way to another app.
    // An APK only ever shows its folder.
    saveAndOpen:
      !start || /\.apk$/i.test(path)
        ? null
        : sharer?.open
          ? () => {
              openOnceSaved()
              start()
            }
          : start,
    cancel
  }
}

/** A file a bot sent to this chat, as desktop draws it: a video plays in place, the rest is a card. */
export function MobileBotFileCard({ path }: { path: string }): React.JSX.Element {
  const styles = useThemedStyles(stylesSheet)
  const t = useMobileTranslation()
  const controls = useBotFileControls(path)
  const { client, action } = controls
  const openFile = useMobileNativeChatOpenFile()
  const kind = attachmentKind(path)
  const documentKind = kind === 'pdf' || kind === 'office' ? kind : null
  const doc = useDocumentCardOpen(path, documentKind, openFile)
  // A saved copy that another app will show needs no second download.
  const preview = doc
    ? ((doc.inApp ? null : controls.saved?.open) ?? doc.open)
    : openFile && kind !== 'download'
      ? () => openFile(path)
      : null
  const [videoProblem, setVideoProblem] = useState<string | null>(null)
  if (videoProblem) {
    return (
      <View>
        <FileCard controls={controls} preview={null} />
        <Text style={styles.note} accessibilityLiveRegion="polite">
          {videoProblem}
        </Text>
        <Pressable
          style={({ pressed }) => [styles.retry, pressed && pressedStyle]}
          accessibilityRole="button"
          onPress={() => setVideoProblem(null)}
        >
          <Text style={styles.openText}>{t('common.retry', 'Retry')}</Text>
        </Pressable>
      </View>
    )
  }
  if (client && kind === 'video') {
    return (
      <MobileInlineVideo
        key={path}
        client={client}
        path={path}
        caption={controls.caption}
        action={action}
        onEnlarge={preview ?? undefined}
        onProblem={setVideoProblem}
      />
    )
  }
  const shown = doc?.opening
    ? {
        ...controls,
        caption:
          kind === 'pdf'
            ? t('files.pdfPreview.opening', 'Opening PDF...')
            : t('files.documentPreview.opening', 'Opening document...'),
        action: { Icon: X, label: t('common.cancel', 'Cancel'), run: doc.cancel }
      }
    : controls
  return <FileCard controls={shown} preview={preview} />
}

/** Type icon, name, size, Open and one action, in desktop's order. */
function FileCard({
  controls,
  preview
}: {
  controls: ReturnType<typeof useBotFileControls>
  /** Shows the file, here or in the phone's viewer; null when only another app can. */
  preview: (() => void) | null
}): React.JSX.Element {
  const styles = useThemedStyles(stylesSheet)
  const colors = useMobileColors()
  const t = useMobileTranslation()
  const { name, running, paused, failed, action, saved } = controls
  const { stem, extension } = splitChatFileName(name)
  const open = running ? null : (preview ?? (saved ? saved.open : controls.saveAndOpen))
  const openLabel = t('chat.botFile.open', 'Open')
  const primary = preview ?? open ?? (running && !paused ? null : action?.run)
  return (
    <View
      testID="bot-file-card"
      style={[styles.card, failed && { borderColor: colors.statusRed }]}
      accessibilityState={{ busy: running && !paused }}
    >
      <View style={styles.row}>
        <Pressable
          style={({ pressed }) => [styles.body, pressed && primary && pressedStyle]}
          disabled={!primary}
          accessibilityRole="button"
          accessibilityLabel={
            preview
              ? t('files.fileExplorerRow.previewFile', 'Preview file {{name}}', { name })
              : `${open ? openLabel : (action?.label ?? name)}: ${name}`
          }
          onPress={primary ?? undefined}
        >
          <View style={styles.icon}>
            {createElement(mobileFileTypeIcon(name), {
              size: 18,
              color: colors.textSecondary,
              strokeWidth: 2
            })}
          </View>
          <View style={styles.text}>
            <View style={styles.nameRow}>
              <Text style={[styles.name, styles.stem]} numberOfLines={1}>
                {stem}
              </Text>
              <Text style={styles.name}>{extension}</Text>
            </View>
            <Text
              style={[styles.meta, failed && { color: colors.statusRed }]}
              numberOfLines={running || failed || controls.openNote ? 2 : 1}
              accessibilityLiveRegion="polite"
            >
              {controls.caption}
            </Text>
          </View>
        </Pressable>
        {open ? (
          <Pressable
            testID="bot-file-open"
            style={({ pressed }) => [styles.action, pressed && pressedStyle]}
            accessibilityRole="button"
            accessibilityLabel={`${openLabel}: ${name}`}
            hitSlop={4}
            onPress={open}
          >
            <Eye size={20} color={colors.textSecondary} strokeWidth={2} />
          </Pressable>
        ) : null}
        {paused ? (
          <Pressable
            style={styles.action}
            accessibilityRole="button"
            accessibilityLabel={t('chat.botFile.cancel', 'Cancel download')}
            onPress={controls.cancel}
          >
            <X size={18} color={colors.textSecondary} />
          </Pressable>
        ) : null}
        {action ? (
          <Pressable
            testID="bot-file-action"
            style={({ pressed }) => [styles.action, pressed && pressedStyle]}
            accessibilityRole="button"
            accessibilityLabel={`${action.label}: ${name}`}
            hitSlop={4}
            onPress={action.run}
          >
            {createElement(action.Icon, { size: 20, color: colors.textSecondary, strokeWidth: 2 })}
          </Pressable>
        ) : null}
      </View>
      {running ? (
        <View style={styles.track} pointerEvents="none">
          <View style={[styles.fill, { width: `${controls.percent}%` }]} />
        </View>
      ) : null}
    </View>
  )
}

function mobileBotFileMeta(
  state: MobileBotFileState,
  size: number | null,
  name: string,
  needsUpdate: boolean,
  t: Translate,
  locale: SupportedUiLocale
): string {
  const bytes = (value: number) => formatPreviewByteLength(value, t, locale)
  const type = chatFileTypeLabel(name) ?? t('chat.botFile.file', 'File')
  const described = size === null ? type : `${type} · ${bytes(size)}`
  switch (state.status) {
    case 'running': {
      if (state.phase === 'paused') {
        return t('downloads.paused', 'Paused')
      }
      if (state.phase === 'waiting') {
        return t('downloads.waiting', 'Waiting for connection')
      }
      if (state.phase === 'changed') {
        return t('downloads.changed', 'File changed. Restarted from the beginning.')
      }
      const progress = state.progress
      return progress && progress.total > 0
        ? t('chat.botFile.progress', '{{percent}}% · {{bytes}} / {{total}} · {{speed}}/s', {
            percent: progress.percent,
            ...formatDownloadAmount(progress.bytes, progress.total),
            speed: formatDownloadSpeed(progress.speed)
          })
        : t('chat.botFile.starting', 'Starting download…')
    }
    case 'done':
      return t('chat.botFile.saved', 'Saved · {{size}}', {
        size: size === null ? type : bytes(size)
      })
    case 'failed':
      return state.error instanceof FileShareRefusedError
        ? state.error.message
        : t('chat.botFile.failed', "Couldn't download. Retry when connected.")
    case 'idle':
      return needsUpdate ? t('chat.botFile.needsUpdate', 'Update the app to save files') : described
  }
}
