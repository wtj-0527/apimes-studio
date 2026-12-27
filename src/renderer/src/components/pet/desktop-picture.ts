import type { PetPicture } from '../../../../shared/pets/desktop-pet'
import type { DetectedSpriteCacheEntry } from '../../store/slices/ui/pet-blob-cache'
import { APIMES_PET_SPRITE } from './apimes-bundled-pets'
export async function desktopPicture(
  url: string,
  sprite: PetPicture['sprite'],
  detected: DetectedSpriteCacheEntry | null
): Promise<PetPicture> {
  if (detected?.bitmaps.length) {
    const canvas = document.createElement('canvas')
    const width = Math.max(...detected.bitmaps.map((b) => b.width))
    const height = Math.max(...detected.bitmaps.map((b) => b.height))
    const columns = detected.bitmaps.length
    canvas.width = columns * width
    canvas.height = height
    const ctx = canvas.getContext('2d')!
    detected.bitmaps.forEach((b, i) =>
      ctx.drawImage(b, i * width + (width - b.width) / 2, (height - b.height) / 2)
    )
    return {
      image: canvas.toDataURL(),
      smooth: false,
      sprite: {
        frameWidth: width,
        frameHeight: height,
        columns,
        rows: 1,
        sheetWidth: canvas.width,
        sheetHeight: height,
        fps: detected.fps
      }
    }
  }
  // Keep the original compressed bytes across IPC, including file: assets in packaged builds.
  const image = await new Promise<string>((resolve, reject) => {
    const request = new XMLHttpRequest()
    request.open('GET', url)
    request.responseType = 'blob'
    request.onerror = reject
    request.onload = () => {
      const reader = new FileReader()
      reader.onerror = reject
      reader.onload = () => resolve(String(reader.result))
      reader.readAsDataURL(request.response)
    }
    request.send()
  })
  return { image, sprite, smooth: sprite === APIMES_PET_SPRITE }
}
