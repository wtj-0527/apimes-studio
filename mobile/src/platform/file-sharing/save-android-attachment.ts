import { Directory, FileMode, type File } from 'expo-file-system'
import { discardUnreturnedMediaFile } from '../media-picking/native-media-device'

export async function saveAndroidAttachment(file: File): Promise<void> {
  try {
    const folder = await Directory.pickDirectoryAsync()
    const target = folder.createFile(file.name, file.type || 'application/octet-stream')
    try {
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
    } catch (error) {
      discardUnreturnedMediaFile(target)
      throw error
    }
  } finally {
    discardUnreturnedMediaFile(file)
  }
}
