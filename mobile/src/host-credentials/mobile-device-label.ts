import { mobileAppName } from '../../../src/shared/branding/apimes-brand'
import Constants from 'expo-constants'
import { Platform } from 'react-native'
import { androidDeviceNames } from '../../modules/apimes-device-name/src'
import { sliceAtCodeUnitLimit } from '../../../src/shared/text/surrogate-safe-text-slice'
import {
  isGenericMobileDeviceLabel,
  isPlaceholderMobileDeviceLabel
} from '../../../src/shared/remote-runtime/pairing/mobile-device-label'

/** Like `iOS 26.1` or `Android 16`. */
export function phoneOs(): string {
  const { OS, constants, Version } = Platform
  if (OS !== 'android') {
    return OS === 'ios' ? `iOS ${Version ?? ''}`.trim() : ''
  }
  // Android's own Version is the API level.
  const release = constants && 'Release' in constants ? constants.Release : ''
  return `Android ${typeof release === 'string' ? release : ''}`.trim()
}

/** The name its owner gave an Android phone in the system settings, else the one it is sold under. */
function androidName(model: string): string | undefined {
  return androidDeviceNames()
    .map((name) => name.replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim())
    .find((name) => name !== model && !isGenericMobileDeviceLabel(name))
}

export function resolveMobileDeviceLabel(): string {
  const constantName = typeof Constants?.deviceName === 'string' ? Constants.deviceName.trim() : ''
  // On Android that is the model.
  const named = Platform?.OS === 'android' ? androidName(constantName) : undefined
  if (named) {
    return sliceAtCodeUnitLimit(named, 64).trim()
  }
  if (constantName && !isGenericMobileDeviceLabel(constantName)) {
    return sliceAtCodeUnitLimit(constantName, 64)
  }
  const constants: object | null =
    Platform?.constants && typeof Platform.constants === 'object' ? Platform.constants : null
  if (Platform?.OS === 'android') {
    const model =
      constants && 'Model' in constants && typeof constants.Model === 'string'
        ? constants.Model.trim()
        : ''
    return model && !isPlaceholderMobileDeviceLabel(model)
      ? sliceAtCodeUnitLimit(model, 64)
      : 'Android'
  }
  if (Platform?.OS === 'ios') {
    return constants && 'interfaceIdiom' in constants && constants.interfaceIdiom === 'pad'
      ? 'iPad'
      : 'iPhone'
  }
  return `${mobileAppName()} Mobile`
}
