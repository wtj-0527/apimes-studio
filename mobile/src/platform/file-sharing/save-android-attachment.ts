import AsyncStorage from '@react-native-async-storage/async-storage'
import { Directory, FileMode, type File } from 'expo-file-system'
import { PermissionsAndroid, Platform } from 'react-native'
import { copySavedFile, saveToDownloads } from '../../../modules/apimes-mobile-web-shell/src/index'
import { BridgeNativeVerbRefusedError } from '../../mobile-web-shell/host-bridge/bridge-host-errors'
import { discardUnreturnedMediaFile } from '../media-picking/native-media-device'
import { appKey } from '../../storage/app-storage-names'

// The folder the user picked in Settings, if any; without one, saves go to Download/APIMes. Picking takes a
// persistable grant on it (takePersistableUriPermission in expo-file-system), so saves write there without asking.
export const ANDROID_SAVE_FOLDER_KEY = appKey('androidSaveFolder')

export function readAndroidSaveFolder(): Promise<string | null> {
  return AsyncStorage.getItem(ANDROID_SAVE_FOLDER_KEY).catch(() => null)
}

/** Saves go back to Download/APIMes. */
export function clearAndroidSaveFolder(): Promise<void> {
  return AsyncStorage.removeItem(ANDROID_SAVE_FOLDER_KEY).catch(() => undefined)
}

// expo-file-system's PickerCancelledException, named by its class (FileSystemExceptions.kt).
function isPickerCancelled(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === 'ERR_PICKER_CANCELLED'
  )
}

async function pickFolder(initialUri?: string | null): Promise<Directory | null> {
  try {
    return await Directory.pickDirectoryAsync(initialUri ?? undefined)
  } catch (error) {
    if (isPickerCancelled(error)) {
      return null
    }
    throw error
  }
}

/** Opens the system folder picker at `initialUri` and remembers the pick; null when the user backs out. */
export async function pickAndroidSaveFolder(initialUri?: string | null): Promise<Directory | null> {
  const folder = await pickFolder(initialUri)
  if (folder) {
    await AsyncStorage.setItem(ANDROID_SAVE_FOLDER_KEY, folder.uri).catch(() => undefined)
  }
  return folder
}

/** Copies a saved file into a folder picked for it alone; its URI, or null when the user backs out. */
export async function copySavedFileToPickedFolder(
  file: Pick<SavedAndroidAttachment, 'uri' | 'name' | 'mime'>
): Promise<string | null> {
  const folder = await pickFolder()
  if (!folder) {
    return null
  }
  const target = folder.createFile(file.name, file.mime)
  try {
    await copySavedFile(file.uri, target.uri)
  } catch (error) {
    discardUnreturnedMediaFile(target)
    throw error
  }
  return folder.uri
}

/** The folder's own name from a SAF tree URI, e.g. "Download" for …/tree/primary%3ADownload; null for a volume's root. */
export function androidSaveFolderName(uri: string): string | null {
  const tree = /\/tree\/([^/?#]+)/.exec(uri)?.[1]
  if (!tree) {
    return null
  }
  let documentId: string
  try {
    documentId = decodeURIComponent(tree)
  } catch {
    return null
  }
  const path = documentId.slice(documentId.indexOf(':') + 1)
  return path.split('/').findLast((part) => part.length > 0) ?? null
}

/** A new file in the remembered folder, or null when there is none or its grant is gone (revoked in
 *  Settings, the folder deleted or its storage removed). */
async function fileInRememberedFolder(
  file: File
): Promise<{ target: File | null; uri: string | null }> {
  const uri = await readAndroidSaveFolder()
  if (!uri) {
    return { target: null, uri: null }
  }
  try {
    return { target: new Directory(uri).createFile(file.name, mimeOf(file)), uri }
  } catch {
    return { target: null, uri }
  }
}

function mimeOf(file: File): string {
  return file.type || 'application/octet-stream'
}

/** Where a save landed, for opening it later. */
export type SavedAndroidAttachment = { uri: string; name: string; mime: string; folderUri?: string }

/** Saves into the folder picked in Settings while its grant works, else into Download/APIMes. */
export async function saveAndroidAttachment(
  file: File,
  retainSource = false
): Promise<SavedAndroidAttachment> {
  try {
    const mime = mimeOf(file)
    const { target, uri } = await fileInRememberedFolder(file)
    if (target && uri) {
      try {
        await copyInto(file, target, retainSource)
      } catch (error) {
        discardUnreturnedMediaFile(target)
        throw error
      }
      return { folderUri: uri, uri: target.uri, name: file.name, mime }
    }
    await ensureLegacyStorageAccess()
    return { uri: await saveToDownloads(file.uri, file.name, mime), name: file.name, mime }
  } finally {
    if (!retainSource) {
      discardUnreturnedMediaFile(file)
    }
  }
}

// Android 9 and older write Download/APIMes as a plain folder, which needs storage access first.
async function ensureLegacyStorageAccess(): Promise<void> {
  if (Platform.OS !== 'android' || Number(Platform.Version) >= 29) {
    return
  }
  const permission = PermissionsAndroid.PERMISSIONS.WRITE_EXTERNAL_STORAGE
  if ((await PermissionsAndroid.request(permission)) !== PermissionsAndroid.RESULTS.GRANTED) {
    throw new BridgeNativeVerbRefusedError(
      'native_save_permission_denied',
      'storage access for Download/APIMes was refused'
    )
  }
}

async function copyInto(file: File, target: File, checkSource: boolean): Promise<void> {
  const source = file.open(FileMode.ReadOnly)
  try {
    const output = target.open(FileMode.WriteOnly)
    try {
      let remaining = file.size
      while (remaining > 0) {
        if (checkSource && !file.exists) {
          throw new Error('Download cancelled')
        }
        const bytes = await source.readBytes(Math.min(remaining, 256 * 1024))
        if (!bytes.length) {
          throw new Error('Incomplete attachment')
        }
        await output.writeBytes(bytes)
        remaining -= bytes.length
      }
    } finally {
      output.close()
    }
  } finally {
    source.close()
  }
}
