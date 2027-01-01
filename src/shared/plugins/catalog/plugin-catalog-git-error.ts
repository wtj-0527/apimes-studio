import { readRuntimeRpcErrorCode } from '../../remote-runtime/rpc/runtime-rpc-error-code'

export const CATALOG_GIT_MISSING = 'plugin_catalog_git_missing'
export const CATALOG_WINDOWS_GIT_MISSING = 'plugin_catalog_windows_git_missing'
export const CATALOG_UNREACHABLE = 'plugin_catalog_unreachable'
export const CATALOG_ACCESS_DENIED = 'plugin_catalog_access_denied'
export const CATALOG_NOT_FOUND = 'plugin_catalog_not_found'
export const CATALOG_INVALID = 'plugin_catalog_invalid'
export const CATALOG_FAILED = 'plugin_catalog_failed'
const CATALOG_ERROR_CODES = [
  CATALOG_GIT_MISSING,
  CATALOG_WINDOWS_GIT_MISSING,
  CATALOG_UNREACHABLE,
  CATALOG_ACCESS_DENIED,
  CATALOG_NOT_FOUND,
  CATALOG_INVALID,
  CATALOG_FAILED
] as const

export type PluginCatalogErrorCode = (typeof CATALOG_ERROR_CODES)[number]

/** Main's catalog failure code from a rejected refresh or a source state's error text. */
export function readCatalogGitErrorCode(error: unknown): PluginCatalogErrorCode | null {
  const code = readRuntimeRpcErrorCode(error, CATALOG_ERROR_CODES)
  return CATALOG_ERROR_CODES.find((known) => known === code) ?? null
}

/** A catalog failure's text without the trailing code, for output that says the reason itself. */
export function catalogErrorDetail(message: string): string {
  const code = CATALOG_ERROR_CODES.find((known) => message.endsWith(`: ${known}`))
  return code ? message.slice(0, -`: ${code}`.length) : message
}
