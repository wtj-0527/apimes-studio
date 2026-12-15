import { useEffect, useState } from 'react'
import { ListRow } from '../components/list/ListGroup'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import {
  androidSaveFolderName,
  clearAndroidSaveFolder,
  pickAndroidSaveFolder,
  readAndroidSaveFolder
} from '../platform/file-sharing/save-android-attachment'
import { SettingsSection } from './settings-screen-frame'

/** Android only: where chat files save, as the SAF folder the user granted. */
export function AndroidSaveFolderSection() {
  const t = useMobileTranslation()
  // undefined while the stored folder loads, so the row doesn't flash "Ask when saving".
  const [folder, setFolder] = useState<string | null | undefined>(undefined)
  useEffect(() => {
    let live = true
    void readAndroidSaveFolder().then((uri) => live && setFolder(uri))
    return () => {
      live = false
    }
  }, [])
  const pick = async () => {
    const picked = await pickAndroidSaveFolder(folder).catch(() => null)
    if (picked) {
      setFolder(picked.uri)
    }
  }
  const clear = async () => {
    await clearAndroidSaveFolder()
    setFolder(null)
  }
  const value =
    folder === undefined
      ? undefined
      : folder === null
        ? t('settings.saveFolder.askEachTime', 'Ask when saving')
        : (androidSaveFolderName(folder) ?? t('settings.saveFolder.storageRoot', 'Device storage'))
  return (
    <SettingsSection
      title={t('settings.saveFolder.heading', 'Files')}
      footer={t(
        'settings.saveFolder.footer',
        'Files you download from chat save here. Clear it to choose a folder on the next save.'
      )}
    >
      <ListRow
        key="folder"
        title={t('settings.saveFolder.folder', 'Save folder')}
        value={value}
        navigates
        onPress={() => void pick()}
        testID="chat-save-folder"
      />
      {folder ? (
        <ListRow
          key="clear"
          title={t('settings.saveFolder.clear', 'Clear save folder')}
          onPress={() => void clear()}
          testID="chat-save-folder-clear"
        />
      ) : null}
    </SettingsSection>
  )
}
