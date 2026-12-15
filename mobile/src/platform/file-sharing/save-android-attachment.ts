import AsyncStorage from '@react-native-async-storage/async-storage'
import { Directory, FileMode, type File } from 'expo-file-system'
import { discardUnreturnedMediaFile } from '../media-picking/native-media-device'
import { appKey } from '../../storage/app-storage-names'

// The folder the user last picked. Picking takes a persistable grant on it
// (takePersistableUriPermission in expo-file-system), so later saves write there without asking.
export const ANDROID_SAVE_FOLDER_KEY = appKey('androidSaveFolder')

/** A new file in the remembered folder, or null when there is none or its grant is gone (revoked in
 *  Settings, the folder deleted or its storage removed). */
async function fileInRememberedFolder(
  file: File
): Promise<{ target: File | null; uri: string | null }> {
  const uri = await AsyncStorage.getItem(ANDROID_SAVE_FOLDER_KEY).catch(() => null)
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
      const folder = await Directory.pickDirectoryAsync(uri ?? undefined)
      target = folder.createFile(file.name, mimeOf(file))
      await AsyncStorage.setItem(ANDROID_SAVE_FOLDER_KEY, folder.uri).catch(() => undefined)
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
