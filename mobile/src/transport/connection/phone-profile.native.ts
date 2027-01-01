import { Dimensions, Platform } from 'react-native'
import { installedVersion } from '../../installed-version'

function phoneType() {
  if (Platform.OS === 'ios') {
    return Platform.isPad ? 'ipad' : 'iphone'
  }
  if (Platform.OS === 'android') {
    const { width, height } = Dimensions.get('screen')
    return Math.min(width, height) >= 600 ? 'android_tablet' : 'android_phone'
  }
  return 'unknown'
}

export function phoneProfile(): string[] {
  const version = installedVersion() ?? ''
  return [`phone:${phoneType()}:${/^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(version) ? version : ''}`]
}
