import { translate } from '../../i18n/mobile-i18n'

import type { SavedAndroidAttachment } from './save-android-attachment'

/** An APK: this app may not install one, so it is shown in its folder instead of opened. */
export function isAndroidPackage(file: Pick<SavedAndroidAttachment, 'name' | 'mime'>): boolean {
  return (
    /\.apk$/i.test(file.name) ||
    file.mime.toLowerCase() === 'application/vnd.android.package-archive'
  )
}

/** Copy for a finished download's notification; `open` is absent when the file has no Open. */
export function savedFileLabels(file: SavedAndroidAttachment) {
  return {
    ...downloadFolderLabels(),
    ...(isAndroidPackage(file) ? {} : { open: translate('chat.botFile.open', 'Open') }),
    noApp: translate('chat.botFile.noAppToOpen', 'No app can open this type of file'),
    openFailed: translate('chat.botFile.openFailed', "Couldn't open the file")
  }
}

export function downloadFolderLabels() {
  return {
    openFolder: translate('chat.botFile.openFolder', 'Open folder'),
    folderFailed: translate('files.fileExplorerRow.loadFolderFailed', 'Unable to load folder'),
    location: translate('chat.botFile.location', 'Look in {{folder}}', { folder: '%s' }),
    default: translate('chat.botFile.defaultFolder', 'Downloads/APIMes'),
    selected: translate('chat.botFile.selectedFolder', 'your chosen folder'),
    missing: translate('chat.botFile.openNeedsDownload', 'Download it again to open it'),
    denied: translate('chat.botFile.denied', 'Access to the saved file was denied'),
    unavailable: translate('chat.botFile.unavailable', 'Cannot read the saved file right now')
  }
}
