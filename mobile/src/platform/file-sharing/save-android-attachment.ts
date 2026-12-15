import AsyncStorage from '@react-native-async-storage/async-storage'
import { Directory, FileMode, type File } from 'expo-file-system'
import { BridgeNativeVerbRefusedError } from '../../mobile-web-shell/host-bridge/bridge-host-errors'
import { discardUnreturnedMediaFile } from '../media-picking/native-media-device'
import { appKey } from '../../storage/app-storage-names'

// The folder the user last picked. Picking takes a persistable grant on it
// (takePersistableUriPermission in expo-file-system), so later saves write there without asking.
export const ANDROID_SAVE_FOLDER_KEY = appKey('androidSaveFolder')

export function readAndroidSaveFolder(): Promise<string | null> {
  return AsyncStorage.getItem(ANDROID_SAVE_FOLDER_KEY).catch(() => null)
}

/** Next save asks for a folder again. */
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

/** Opens the system folder picker at `initialUri` and remembers the pick; null when the user backs out. */
export async function pickAndroidSaveFolder(initialUri?: string | null): Promise<Directory | null> {
  let folder: Directory
  try {
    folder = await Directory.pickDirectoryAsync(initialUri ?? undefined)
  } catch (error) {
    if (isPickerCancelled(error)) {
      return null
    }
    throw error
  }
  await AsyncStorage.setItem(ANDROID_SAVE_FOLDER_KEY, folder.uri).catch(() => undefined)
  return folder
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

/** Saves into the folder the user granted before; asks for one only the first time and after that
 *  grant stops working, opening the picker where the old folder was. */
export async function saveAndroidAttachment(file: File): Promise<void> {
  try {
    let { target, uri } = await fileInRememberedFolder(file)
    if (!target) {
      const folder = await pickAndroidSaveFolder(uri)
      if (!folder) {
        throw new BridgeNativeVerbRefusedError(
          'native_save_cancelled',
          'the save folder pick was cancelled'
        )
      }
      target = folder.createFile(file.name, mimeOf(file))
    }
    try {
      await copyInto(file, target)
    } catch (error) {
      discardUnreturnedMediaFile(target)
      throw error
    }
  } finally {
    discardUnreturnedMediaFile(file)
  }
}

async function copyInto(file: File, target: File): Promise<void> {
  const source = file.open(FileMode.ReadOnly)
  try {
    const output = target.open(FileMode.WriteOnly)
    try {
      let remaining = file.size
      while (remaining > 0) {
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
