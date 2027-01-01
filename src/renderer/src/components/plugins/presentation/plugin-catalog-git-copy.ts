import type { Translate } from '@/i18n/use-translate'
import {
  CATALOG_ACCESS_DENIED,
  CATALOG_FAILED,
  CATALOG_GIT_MISSING,
  CATALOG_INVALID,
  CATALOG_NOT_FOUND,
  CATALOG_UNREACHABLE,
  CATALOG_WINDOWS_GIT_MISSING,
  readCatalogGitErrorCode
} from '../../../../../shared/plugins/catalog/plugin-catalog-git-error'

/** Why a catalog action failed and what to do next; undefined when main gave no reason. */
export function pluginCatalogGitCopy(cause: unknown, t: Translate): string | undefined {
  switch (readCatalogGitErrorCode(cause)) {
    case CATALOG_WINDOWS_GIT_MISSING:
      return t(
        'plugins.catalogWindowsGitMissing',
        'Orca can’t find Git on Windows. Git in WSL alone won’t work. Install Git for Windows or add Git to the Windows PATH, then restart Orca and refresh.'
      )
    case CATALOG_GIT_MISSING:
      return t(
        'plugins.catalogGitMissing',
        'Orca can’t find Git. Install Git on this computer or add it to PATH, then restart Orca and refresh.'
      )
    case CATALOG_UNREACHABLE:
      return t(
        'plugins.catalogUnreachable',
        'Couldn’t connect to the server. Check your network, proxy and certificates, then try again.'
      )
    case CATALOG_ACCESS_DENIED:
      return t(
        'plugins.catalogAccessDenied',
        'Git couldn’t open this repository. Check that the address is right, you’re signed in to Git and your account has access.'
      )
    case CATALOG_NOT_FOUND:
      return t(
        'plugins.catalogNotFound',
        'The repository has no such branch, tag or commit. Check what you entered.'
      )
    case CATALOG_INVALID:
      return t(
        'plugins.catalogInvalid',
        'The catalog’s content isn’t valid. Update Orca and try again, or contact the catalog’s maintainer.'
      )
    case CATALOG_FAILED:
      return pluginCatalogUnknownFailureCopy(t)
    case null:
      return undefined
  }
}

function pluginCatalogUnknownFailureCopy(t: Translate): string {
  return t(
    'plugins.catalogFailed',
    'Something went wrong while loading it. Try again, and restart Orca if it keeps failing.'
  )
}

/** The reason a source's own error gives; older hosts and unreadable saved copies send no code. */
export function pluginCatalogSourceErrorCopy(
  error: string | undefined,
  t: Translate
): string | undefined {
  return error ? (pluginCatalogGitCopy(error, t) ?? pluginCatalogUnknownFailureCopy(t)) : undefined
}
