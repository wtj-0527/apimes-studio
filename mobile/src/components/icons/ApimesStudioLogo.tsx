// APIMes fork layer (docs/apimes/FORK.md): APIMes Studio's mark, the desktop app's cat
// (resources/build/icon.png), in place of Orca's logo wherever the app shows its own brand.
import { Image } from 'react-native'

type Props = {
  /** Height in points; the mark is square. */
  size?: number
}

const LOGO = require('../../../assets/apimes-studio-logo.png')

export function ApimesStudioLogo({ size = 24 }: Props) {
  return (
    <Image
      source={LOGO}
      style={{ width: size, height: size }}
      resizeMode="contain"
      accessibilityIgnoresInvertColors
    />
  )
}
