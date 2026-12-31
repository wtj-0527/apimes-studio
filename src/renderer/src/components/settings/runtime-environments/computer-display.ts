import type { DesktopView } from '#shared/apimes/desktop-remote'
import { translate } from '@/i18n/i18n'
import {
  compareAppVersions,
  isValidAppVersion
} from '../../../../../shared/app-lifecycle/identity/app-version'
import type { Translate } from '@/i18n/use-translate'

function displayName(raw?: string | null) {
  const name = raw
    ?.trim()
    .replace(/\.$/, '')
    .replace(/\.(local|lan)$/i, '')
  if (
    !name ||
    /^(bogon|localhost)(\.|$)|^(\d+\.){3}\d+$|^\[?[a-f\d.]*:[a-f\d.:]+(%[\w-]+)?\]?$/i.test(name)
  ) {
    return null
  }
  return name === raw?.trim() ? name : name.replace(/-/g, ' ')
}

export function computerName(
  saved: string,
  published?: string | null,
  original?: string,
  platform?: NodeJS.Platform,
  t: Translate = translate
) {
  if (original !== undefined && saved !== original) {
    return saved
  }
  const name = displayName(published) ?? displayName(saved)
  if (name) {
    return name
  }
  const label =
    platform === 'darwin'
      ? 'Mac'
      : platform === 'win32'
        ? 'Windows'
        : platform === 'linux'
          ? 'Linux'
          : null
  return label
    ? t('desktopAccess.platform', '{{platform}} computer', { platform: label })
    : t('desktopAccess.computer', 'Computer')
}
/** The computers connected with this one in either direction, each once. */
export const connectedNames = (devices: DesktopView['devices'] = [], t: Translate) => [
  ...new Set(devices.map((d) => computerName(d.name, d.machineName, undefined, undefined, t)))
]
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
