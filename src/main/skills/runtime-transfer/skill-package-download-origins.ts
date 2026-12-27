import { shareStorageOrigins } from '../../../shared/branding/apimes-cloud'

/** Where a skill or bot package may be downloaded from; a dev build adds the configured test origins. */
export function skillPackageDownloadOrigins(allowConfiguredOrigins: boolean): string[] {
  const origins = [...shareStorageOrigins()]
  if (allowConfiguredOrigins && process.env.APIMES_STUDIO_SKILL_PACKAGE_DOWNLOAD_ORIGINS) {
    origins.push(
      ...process.env.APIMES_STUDIO_SKILL_PACKAGE_DOWNLOAD_ORIGINS.split(',')
        .map((origin) => origin.trim())
        .filter(Boolean)
    )
  }
  return [...new Set(origins)]
}
