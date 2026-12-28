import { useEffect, useState, useSyncExternalStore } from 'react'
import { Alert, AppState, DeviceEventEmitter, Platform } from 'react-native'
import {
  openFileManager,
  openSavedFile,
  shareFile,
  takeUnopenedFolder
} from '../../../modules/apimes-mobile-web-shell/src/index'
import { ExternalLink, FolderInput, FolderOpen, Share } from '../../components/icons/app-icons'
import { ActionSheetModal, type ActionSheetAction } from '../../components/sheets/ActionSheetModal'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { isAndroidPackage } from '../../platform/file-sharing/download-folder-labels'
import {
  androidSaveFolderName,
  copySavedFileToPickedFolder
} from '../../platform/file-sharing/save-android-attachment'
import {
  dismissUnopenedFolder,
  readUnopenedFolder,
  showUnopenedFolder,
  subscribeUnopenedFolder,
  type UnopenedFolder
} from '../../platform/file-sharing/unopened-folder'

/** Where a saved file is and what can be done with it, on a phone where no app opens its folder. */
export function UnopenedFolderSheet() {
  const t = useMobileTranslation()
  const pending = useSyncExternalStore(subscribeUnopenedFolder, readUnopenedFolder)
  // Kept while the sheet slides away.
  const [shown, setShown] = useState<UnopenedFolder | null>(null)
  if (pending && pending !== shown) {
    setShown(pending)
  }
  useEffect(() => {
    if (Platform.OS !== 'android') {
      return
    }
    const take = () =>
      void takeUnopenedFolder().then(
        (file) => file && showUnopenedFolder(file),
        () => undefined
      )
    take()
    const state = AppState.addEventListener('change', (next) => {
      if (next === 'active') {
        take()
      }
    })
    // A notification can be tapped while the app is already in front, with no state change to read it on.
    const event = DeviceEventEmitter.addListener('ApimesUnopenedFolder', take)
    return () => {
      state.remove()
      event.remove()
    }
  }, [])
  const file = pending ?? shown
  if (!file) {
    return null
  }
  const isPackage = isAndroidPackage(file)
  const attempt = (work: () => Promise<unknown>, failed: string) => () =>
    void work().catch(() => Alert.alert(file.name, failed))
  const openFailed = t('chat.botFile.openFailed', "Couldn't open the file")
  const actions: ActionSheetAction[] = [
    {
      id: 'share',
      label: t('files.fileExplorerRowActions.share', 'Share'),
      icon: Share,
      closeBeforePress: true,
      onPress: attempt(() => shareFile(file.uri, file.mime), openFailed)
    }
  ]
  if (file.canSaveTo) {
    actions.push({
      id: 'save-to',
      label: t('chat.botFile.saveTo', 'Save to…'),
      icon: FolderInput,
      closeBeforePress: true,
      onPress: attempt(
        async () => {
          const folder = await copySavedFileToPickedFolder(file)
          if (folder) {
            const name = androidSaveFolderName(folder)
            Alert.alert(
              file.name,
              name
                ? t('chat.botFile.savedTo', 'Saved to {{folder}}', { folder: name })
                : t('downloads.done', 'Download complete')
            )
          }
        },
        t('files.filePreviewScreen.saveFailed', 'Unable to save file')
      )
    })
  }
  if (!isPackage) {
    actions.push({
      id: 'open',
      label: t('chat.botFile.open', 'Open'),
      icon: ExternalLink,
      closeBeforePress: true,
      onPress: () =>
        void openSavedFile(file.uri, file.name, file.mime).catch((error: unknown) =>
          Alert.alert(
            file.name,
            error instanceof Error && 'code' in error && error.code === 'native_open_no_app'
              ? t('chat.botFile.noAppToOpen', 'No app on this phone can open this type of file')
              : openFailed
          )
        )
    })
  }
  if (file.hasManager) {
    actions.push({
      id: 'file-manager',
      group: 'file-manager',
      label: t('chat.botFile.openFileManager', 'Open file manager'),
      hint: t('chat.botFile.openFileManagerHint', 'You will need to find the folder yourself'),
      hintLines: 2,
      icon: FolderOpen,
      closeBeforePress: true,
      onPress: attempt(
        async () => {
          if (!(await openFileManager())) {
            throw new Error('no file manager started')
          }
        },
        t('chat.botFile.openFileManagerFailed', "Couldn't open the file manager")
      )
    })
  }
  return (
    <ActionSheetModal
      visible={pending !== null}
      centeredTitle
      title={t('chat.botFile.saveLocation', 'Save location')}
      message={[
        file.name,
        t('chat.botFile.location', 'Look in {{folder}}', { folder: file.location }),
        ...(isPackage
          ? [
              t(
                'chat.botFile.installFromFiles',
                'To install it, tap it in the system Files app or your file manager.'
              )
            ]
          : [])
      ].join('\n')}
      actions={actions}
      cancelLabel={t('common.cancel', 'Cancel')}
      onClose={dismissUnopenedFolder}
      onAfterClose={() => setShown(null)}
    />
  )
}
