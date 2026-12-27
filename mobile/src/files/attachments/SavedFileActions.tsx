import { useState } from 'react'
import { Pressable, Text, View } from 'react-native'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import {
  FileShareRefusedError,
  type FileSharer
} from '../../platform/file-sharing/file-sharer-contract'
import { pressedStyle, radii, spacing, typography } from '../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'
import { useFolderActionLabel } from './use-folder-action-label'
import { openMobileBotFile, useMobileBotFileState } from './mobile-bot-file-downloads'

export type SavedFileOpener = {
  /** Null for a file this app can't open, such as an APK, which is only shown in its folder. */
  open: (() => void) | null
  openFolder: () => void
  folderLabel: string
}

/** Opens a chat file saved on this phone; `saved` is null until it is, and on an iPhone, which has no such folder. */
export function useSavedFileOpener(path: string, sharer: FileSharer | null) {
  const t = useMobileTranslation()
  const state = useMobileBotFileState(path, sharer)
  // Why the saved file didn't open (no app for its type); the file stays saved.
  const [note, setNote] = useState<string | null>(null)
  function run(folder?: true) {
    if (!sharer) {
      return
    }
    setNote(null)
    openMobileBotFile(sharer, path, folder).catch((error: unknown) =>
      setNote(
        error instanceof FileShareRefusedError
          ? error.message
          : t('chat.botFile.openFailed', "Couldn't open the file")
      )
    )
  }
  const folderLabel = useFolderActionLabel(sharer)
  // Without `folder`, so an older phone app, which already shows an APK's folder, still does.
  const isPackage = /\.apk$/i.test(path)
  const saved: SavedFileOpener | null =
    state.status === 'done' && sharer?.open
      ? {
          open: isPackage ? null : () => run(),
          openFolder: () => run(isPackage ? undefined : true),
          folderLabel
        }
      : null
  return { state, saved, note, clearNote: () => setNote(null) }
}

/** Open and Open folder, side by side at equal widths. */
export function SavedFileActions({
  name,
  saved,
  openLabel
}: {
  name: string
  saved: SavedFileOpener
  /** Names the button where Open would read as the page already showing the file. */
  openLabel?: string
}): React.JSX.Element {
  const styles = useThemedStyles(stylesSheet)
  const t = useMobileTranslation()
  const actions = [
    ...(saved.open
      ? [{ id: 'open', label: openLabel ?? t('chat.botFile.open', 'Open'), run: saved.open }]
      : []),
    {
      id: 'folder',
      label: saved.folderLabel,
      run: saved.openFolder
    }
  ]
  return (
    <View style={styles.row}>
      {actions.map(({ id, label, run }) => (
        <Pressable
          key={id}
          testID={`saved-file-${id}`}
          style={({ pressed }) => [styles.button, pressed && pressedStyle]}
          accessibilityRole="button"
          accessibilityLabel={`${label}: ${name}`}
          hitSlop={{ top: 4, bottom: 4 }}
          onPress={run}
        >
          <Text style={styles.label} numberOfLines={1}>
            {label}
          </Text>
        </Pressable>
      ))}
    </View>
  )
}

const stylesSheet = themedStyleSheet((colors) => ({
  row: {
    flexDirection: 'row',
    gap: spacing.sm
  },
  // 36pt and its hit slop make the phone's 44pt touch target.
  button: {
    flex: 1,
    minWidth: 0,
    height: 36,
    paddingHorizontal: spacing.sm,
    borderRadius: radii.control,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.composerControl
  },
  label: {
    color: colors.textPrimary,
    fontSize: typography.bodySize,
    fontWeight: '500'
  }
}))
