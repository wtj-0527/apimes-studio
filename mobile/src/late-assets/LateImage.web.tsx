import { useState } from 'react'
import { Image, type ImageProps, type ImageSourcePropType } from 'react-native'
import { whenLateAssetArrives } from './late-asset-arrival'

// The page build hands a bundled picture over as its URL.
function bundledImageUrl(source: ImageSourcePropType | undefined): string | null {
  return typeof source === 'string' ? source : null
}

async function loadImage(url: string): Promise<void> {
  const image = new window.Image()
  image.src = url
  await image.decode()
}

/** A bundled picture that may land after the page opens: its box stays empty until then, so nothing moves. */
export function LateImage(props: ImageProps) {
  const [arrivedUrl, setArrivedUrl] = useState<string | null>(null)
  const url = bundledImageUrl(props.source)
  return (
    <Image
      {...props}
      // A failed picture is not asked for again, so its arrival mounts a fresh one.
      key={arrivedUrl !== null && arrivedUrl === url ? 'arrived' : 'first'}
      onError={(event) => {
        props.onError?.(event)
        if (url !== null && arrivedUrl !== url) {
          void whenLateAssetArrives(url, () => loadImage(url)).then(() => setArrivedUrl(url))
        }
      }}
    />
  )
}
