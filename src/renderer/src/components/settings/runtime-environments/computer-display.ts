import {
  compareAppVersions,
  isValidAppVersion
} from '../../../../../shared/app-lifecycle/identity/app-version'
import type { Translate } from '@/i18n/use-translate'

export function computerName(saved: string, published?: string | null, original?: string) {
  if (original && saved !== original) {
    return saved
  }
  if (!/\.(local|lan)$/i.test(saved)) {
    return saved
  }
  return published?.trim() && !/\.(local|lan)$/i.test(published)
    ? published
    : saved.replace(/\.(local|lan)$/i, '').replace(/-/g, ' ')
}
export function computerVersion(version: string | null | undefined, t: Translate) {
  if (!version) {
    return null
  }
  const match = /^(\d+\.\d+\.\d+)(?:-nightly\.(\d+))?$/.exec(version)
  if (!match) {
    return version
  }
  return match[2]
    ? t('computers.preview', 'Preview {{version}} ({{build}})', {
        version: match[1],
        build: match[2]
      })
    : t('computers.release', 'Stable {{version}}', { version })
}
export function newerTarget(current: string | null | undefined, target: string | null | undefined) {
  return current &&
    target &&
    isValidAppVersion(current) &&
    isValidAppVersion(target) &&
    compareAppVersions(target, current) > 0
    ? target
    : null
}
