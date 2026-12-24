import { MobileSwitch } from '../components/controls/MobileSwitch'
import { androidJobs } from '../platform/downloads/android-jobs'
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

/** Android only: where chat files save, Download/APIMes unless the user picked a SAF folder. */
export function AndroidSaveFolderSection() {
  const t = useMobileTranslation()
  const [enabled, setEnabled] = useState(() => androidJobs?.enabled() ?? false)
  const label = t('downloads.background', 'Background downloads')
  // undefined while the stored folder loads, so the row doesn't flash the default.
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
        ? t('settings.saveFolder.defaultFolder', 'Download/APIMes')
        : (androidSaveFolderName(folder) ?? t('settings.saveFolder.storageRoot', 'Device storage'))
  return (
    <SettingsSection
      title={t('settings.saveFolder.heading', 'Files')}
      footer={t(
        'settings.saveFolder.footer',
        'Files you download from chat save here, in Download/APIMes unless you choose another folder.'
      )}
    >
      {androidJobs ? (
        <ListRow
          title={label}
          accessory={
            <MobileSwitch
              accessibilityLabel={label}
              value={enabled}
              onValueChange={(value) => {
                androidJobs?.configure(value)
                setEnabled(value)
              }}
            />
          }
        />
      ) : null}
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
          title={t('settings.saveFolder.useDefault', 'Save to Download/APIMes')}
          onPress={() => void clear()}
          testID="chat-save-folder-clear"
        />
      ) : null}
    </SettingsSection>
  )
}
