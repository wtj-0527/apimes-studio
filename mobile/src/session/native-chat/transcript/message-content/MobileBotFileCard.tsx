import { createElement, useContext, useEffect, useState } from 'react'
import { Pressable, Text, View } from 'react-native'
import { Check, Download, RotateCw, X } from '../../../../components/icons/app-icons'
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
  openMobileBotFile,
  startMobileBotFileDownload,
  useMobileBotFileState,
  type MobileBotFileState
} from '../../../../files/attachments/mobile-bot-file-downloads'
import { MobileBotCardHostContext } from '../bot-cards/mobile-bot-card-host'
import {
  chatFileBaseName,
  chatFileTypeLabel,
  splitChatFileName
} from '../../../../../../src/shared/native-chat/attachments/chat-file-name'
import { pressedStyle, radii, spacing, typography } from '../../../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../../../theme/themed-styles'
import { useMobileColors } from '../../../../theme/use-mobile-color-scheme'

/** A file a bot sent to this chat, as desktop draws it: type icon, name, size and one action. */
export function MobileBotFileCard({ path }: { path: string }): React.JSX.Element {
  const styles = useThemedStyles(stylesSheet)
  const colors = useMobileColors()
  const t = useMobileTranslation()
  const locale = useMobileUiLocale()
  const sharer = useFileSharer()
  const client = useContext(MobileBotCardHostContext)?.client ?? null
  const state = useMobileBotFileState(path)
  const [size, setSize] = useState<number | null>(null)
  // Why the saved file didn't open (no app for its type); the file stays saved.
  const [openNote, setOpenNote] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    void mobileBotFileSize(client, path).then((bytes) => live && bytes !== null && setSize(bytes))
    return () => {
      live = false
    }
  }, [client, path])
  const name = chatFileBaseName(path)
  const { stem, extension } = splitChatFileName(name)
  const running = state.status === 'running'
  const failed = state.status === 'failed'
  const percent = running ? (state.progress?.percent ?? 0) : 0
  const start = sharer
    ? () => {
        setOpenNote(null)
        startMobileBotFileDownload(sharer, path)
      }
    : null
  const open =
    state.status === 'done' && sharer?.open
      ? () => {
          setOpenNote(null)
          openMobileBotFile(sharer, path).catch((error: unknown) =>
            setOpenNote(
              error instanceof FileShareRefusedError
                ? error.message
                : t('chat.botFile.openFailed', "Couldn't open the file")
            )
          )
        }
      : null
  const action = running
    ? {
        Icon: X,
        label: t('chat.botFile.cancel', 'Cancel download'),
        run: () => cancelMobileBotFileDownload(path)
      }
    : state.status === 'done' || !start
      ? null
      : {
          Icon: failed ? RotateCw : Download,
          label: failed
            ? t('chat.botFile.retry', 'Retry download')
            : t('chat.botFile.download', 'Download'),
          run: start
        }
  const primary = running ? null : state.status === 'done' ? open : start
  const openLabel = /\.apk$/i.test(name)
    ? t('chat.botFile.openFolder', 'Open folder')
    : t('chat.botFile.open', 'Open')
  return (
    <View
      testID="bot-file-card"
      style={[styles.card, failed && { borderColor: colors.statusRed }]}
      accessibilityState={{ busy: running }}
    >
      <Pressable
        style={({ pressed }) => [styles.body, pressed && primary && pressedStyle]}
        disabled={!primary}
        accessibilityRole="button"
        accessibilityLabel={`${action?.label ?? (open ? openLabel : name)}: ${name}`}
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
            numberOfLines={1}
            accessibilityLiveRegion="polite"
          >
            {state.status === 'done' && openNote
              ? openNote
              : mobileBotFileMeta(state, size, name, !sharer, t, locale)}
          </Text>
        </View>
      </Pressable>
      {action ? (
        <Pressable
          style={({ pressed }) => [styles.action, pressed && pressedStyle]}
          accessibilityRole="button"
          accessibilityLabel={`${action.label}: ${name}`}
          hitSlop={4}
          onPress={action.run}
        >
          {createElement(action.Icon, { size: 20, color: colors.textSecondary, strokeWidth: 2 })}
        </Pressable>
      ) : open ? (
        <Pressable
          style={({ pressed }) => [styles.openAction, pressed && pressedStyle]}
          accessibilityRole="button"
          accessibilityLabel={`${openLabel}: ${name}`}
          hitSlop={4}
          onPress={open}
          testID="bot-file-open"
        >
          <Text style={styles.openText}>{openLabel}</Text>
        </Pressable>
      ) : state.status === 'done' ? (
        <View style={styles.action}>
          <Check size={20} color={colors.textMuted} strokeWidth={2} />
        </View>
      ) : null}
      {running ? (
        <View style={styles.track} pointerEvents="none">
          <View style={[styles.fill, { width: `${percent}%` }]} />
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

const ICON_SIZE = 36

const stylesSheet = themedStyleSheet((colors) => ({
  card: {
    width: '100%',
    maxWidth: 360,
    minHeight: 60,
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: radii.surface,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    overflow: 'hidden'
  },
  body: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: spacing.md,
    paddingLeft: spacing.md
  },
  icon: {
    width: ICON_SIZE,
    height: ICON_SIZE,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.composerControl
  },
  text: {
    flex: 1,
    minWidth: 0
  },
  nameRow: {
    flexDirection: 'row',
    minWidth: 0
  },
  name: {
    color: colors.textPrimary,
    fontSize: typography.bodySize,
    fontWeight: '500'
  },
  stem: {
    flexShrink: 1
  },
  meta: {
    color: colors.textMuted,
    fontSize: typography.metaSize,
    marginTop: 2,
    fontVariant: ['tabular-nums']
  },
  // 44pt: the phone's touch target, the card's height less its border.
  action: {
    width: 44,
    height: 44,
    marginRight: spacing.xs,
    borderRadius: radii.control,
    alignItems: 'center',
    justifyContent: 'center'
  },
  openAction: {
    minWidth: 44,
    height: 44,
    marginRight: spacing.xs,
    paddingHorizontal: spacing.md,
    borderRadius: radii.control,
    alignItems: 'center',
    justifyContent: 'center'
  },
  openText: {
    color: colors.textPrimary,
    fontSize: typography.bodySize,
    fontWeight: '500'
  },
  track: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: 2,
    backgroundColor: colors.separator
  },
  fill: {
    height: 2,
    backgroundColor: colors.textSecondary
  }
}))
