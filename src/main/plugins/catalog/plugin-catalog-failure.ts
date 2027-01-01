import {
  CATALOG_ACCESS_DENIED,
  CATALOG_FAILED,
  CATALOG_GIT_MISSING,
  CATALOG_INVALID,
  CATALOG_NOT_FOUND,
  CATALOG_UNREACHABLE,
  CATALOG_WINDOWS_GIT_MISSING,
  type PluginCatalogErrorCode
} from '#shared/plugins/catalog/plugin-catalog-git-error'
import { redactSecretLike } from '#shared/crash-reporting/crash-report-redaction'
import { errorMessage } from '#shared/errors/error-message'
import { readGitCommandFailureStderr } from '#shared/git/commands/git-command-failure-text'
import { GitCommandTimeoutError } from '#shared/git/commands/git-command-timeout'
import { isGitAccessFailure, isGitConnectionFailure } from '#shared/git/remotes/git-access-failure'
import { gitFetchFailureReason, isExecKilledError } from '#shared/git/remotes/git-remote-error'
import { PLUGIN_GIT_TIMEOUT_CODE } from '#shared/plugins/installation/plugin-git-install-input'
import { startSpan } from '../../observability/tracer'
import {
  PLUGIN_GIT_PROXY_FAILED,
  PLUGIN_GIT_PROXY_UNSUPPORTED
} from '../installation/plugin-git-runner'
import { PluginCatalogContentError } from './plugin-catalog-content-error'
import { isMissingCatalogGit } from './plugin-marketplace-git-missing'

// A repository reported missing may be a private one this account can't see, so only a branch, tag or commit counts.
const REF_NOT_FOUND =
  /remote branch .* not found in upstream|couldn['’]t find remote ref|could not find remote ref|not our ref/i
// Git puts curl's own failures (DNS, connect, timeout, proxy, TLS) after this; HTTP statuses read differently.
const CURL_FAILURE =
  /unable to access '[^'\n]*': (?!The requested URL returned error: 4(?!07|08|29))/i
const TLS_OR_PROXY_FAILURE =
  /ssl certificate|certificate verif|schannel|gnutls|ssl_connect|ssl routines|connect tunnel failed|could not resolve proxy|returned error: 407\b/i
// Not git/remotes/fetch-error-classification.ts: lazy Git code shares it, and would then load this plugin chunk.
// A timeout only counts as a word of its own, not as part of an address.
const NETWORK_FAILURE =
  /timed out|(?<![\w/.:-])timeout(?![\w/-]|\.\w)|operation was aborted|network error|network is unreachable|no route to host|could not resolve host|temporary failure in name resolution|(?:couldn['’]t|could not) connect to server|connection (?:refused|reset|closed)|early eof|remote end hung up|rpc failed; curl (?!22\b)|returned error: 5\d\d/i
// Git ends every failed SSH connection with this line, whatever the cause.
const SSH_TRAILER = /could not read from remote repository/gi

// Git repeats the command line, URL and ref in the message, so only its own output is matched.
function failureText(error: unknown): string {
  return readGitCommandFailureStderr(error) || errorMessage(error)
}

export function classifyCatalogFailure(error: unknown): PluginCatalogErrorCode {
  if (isMissingCatalogGit(error)) {
    return process.platform === 'win32' ? CATALOG_WINDOWS_GIT_MISSING : CATALOG_GIT_MISSING
  }
  if (error instanceof PluginCatalogContentError) {
    return CATALOG_INVALID
  }
  const text = failureText(error)
  if (
    error instanceof GitCommandTimeoutError ||
    isExecKilledError(error) ||
    [PLUGIN_GIT_TIMEOUT_CODE, PLUGIN_GIT_PROXY_FAILED, PLUGIN_GIT_PROXY_UNSUPPORTED].includes(
      text
    ) ||
    isGitConnectionFailure(text)
  ) {
    return CATALOG_UNREACHABLE
  }
  if (REF_NOT_FOUND.test(text)) {
    return CATALOG_NOT_FOUND
  }
  if (isGitAccessFailure(text.replace(SSH_TRAILER, ''))) {
    return CATALOG_ACCESS_DENIED
  }
  if (CURL_FAILURE.test(text) || TLS_OR_PROXY_FAILURE.test(text) || NETWORK_FAILURE.test(text)) {
    return CATALOG_UNREACHABLE
  }
  return isGitAccessFailure(text) ? CATALOG_ACCESS_DENIED : CATALOG_FAILED
}

/** One line of the failure with no user name, password, token or query string in its addresses. */
export function catalogFailureLine(text: string): string {
  return redactSecretLike(
    gitFetchFailureReason(text)
      .replace(/([a-z][a-z0-9+.-]*:\/\/)[^\s/?#'"<>]*@/gi, '$1')
      .replace(/([a-z][a-z0-9+.-]*:\/\/[^\s?#'"<>]*)[?#][^\s'"<>]*/gi, '$1')
      // The same marks percent-encoded, once or more.
      .replace(/%(?:25)*(?:3f|23)[^\s'"<>]*/gi, '')
      .replace(/[^\s'"<>@/:]+@(?=[\w.:%-]+:|\[)/g, '')
  )
}

/** Logs why reading a catalog failed, and returns the error its caller passes on. */
export function catalogFailure(
  catalogUrl: string,
  cause: unknown,
  stage: 'refresh' | 'images' = 'refresh'
): Error {
  const code = classifyCatalogFailure(cause)
  const detail = catalogFailureLine(failureText(cause))
  const catalog = catalogFailureLine(catalogUrl)
  console.warn(`[plugins] catalog ${stage} failed: ${code}`, { catalog, detail })
  try {
    // Packaged builds keep no console output, so the local trace file has it too.
    startSpan('plugins.catalog', { attributes: { stage, code, catalog } }).fail(detail)
  } catch {
    // Diagnostics must never change how a refresh fails.
  }
  // The trailing code survives Electron flattening a rejected IPC call to its message.
  return Object.assign(new Error(`${detail}: ${code}`), { code })
}
