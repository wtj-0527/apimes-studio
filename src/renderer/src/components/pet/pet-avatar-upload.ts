import { readBotUploadSrc } from '../bots/avatars/bot-avatar-upload-cache'
import type { PetUpload } from './pet-conversations'

async function petUpload(upload: PetUpload) {
  try {
    const src = await readBotUploadSrc(upload, upload.version)
    if (!src) {
      return null
    }
    // Send a small tile across the pet bridge instead of the full upload on every update.
    const image = new Image()
    image.src = src
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 72
    const context = canvas.getContext('2d')
    if (!context) {
      return null
    }
    context.drawImage(image, 0, 0, 72, 72)
    return canvas.toDataURL()
  } catch {
    return null
  }
}

export function createPetPictures(signal: AbortSignal) {
  const pictures = new Map<string, string | null>()
  return (upload: PetUpload, schedule: () => void) => {
    const key = JSON.stringify([upload.hostId, upload.id, upload.version])
    if (!pictures.has(key)) {
      pictures.set(key, null)
      void petUpload(upload).then((src) => {
        if (src && !signal.aborted) {
          pictures.set(key, src)
          schedule()
        }
      })
    }
    return pictures.get(key) ?? undefined
  }
}
