import { translate } from '../../i18n/mobile-i18n'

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
