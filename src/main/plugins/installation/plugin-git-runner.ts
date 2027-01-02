import { findGitSubcommandIndex } from '../../../shared/git/commands/git-command-classification'
import { GitCommandTimeoutError } from '../../../shared/git/commands/git-command-timeout'
import { resolveConfiguredOrSystemProxyEnv } from '../../network/system-proxy-child-env'
import { PLUGIN_GIT_TIMEOUT_CODE } from '../../../shared/plugins/installation/plugin-git-install-input'
import { gitExecFileAsync } from '../../git/command-runner/git-exec-file'
import { readGitCommandFailureText } from '../../../shared/git/commands/git-command-failure-text'
const PLUGIN_GIT_TIMEOUT_MS = 120_000
export const PLUGIN_GIT_PROXY_UNSUPPORTED = 'Unsupported system proxy for Git download'
/** Stands in for Git output that could hold proxy credentials, when the connection itself failed. */
export const PLUGIN_GIT_PROXY_FAILED = 'Git download failed: could not connect'

/** Overrides any user `protocol.<helper>.allow`, so an insteadOf rewrite cannot reach a custom
 *  git-remote-* helper; a stricter inherited allowlist still narrows it. */
export function pluginGitAllowedProtocols(inherited = process.env.GIT_ALLOW_PROTOCOL): string {
  const allowed = ['https', 'ssh']
  if (inherited === undefined) {
    return allowed.join(':')
  }
  const narrowed = new Set(inherited.split(':'))
  // An empty list allows no transport, matching Git's reading of an empty variable.
  return allowed.filter((name) => narrowed.has(name)).join(':')
}

export function pluginGitEnv(
  args: string[],
  inherited = process.env,
  platform = process.platform
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    ...inherited,
    GIT_ALLOW_PROTOCOL: pluginGitAllowedProtocols(inherited.GIT_ALLOW_PROTOCOL)
  }
  if (platform === 'win32' && args[0] === 'rev-parse') {
    // Cygwin expands HEAD^{commit} to HEAD^commit before Git sees the argument.
    const key = Object.keys(env).find((name) => name.toUpperCase() === 'CYGWIN') ?? 'CYGWIN'
    const options = (env[key] ?? '')
      .split(/\s+/)
      .filter((option) => option && !/^(?:no)?glob(?::|$)/i.test(option))
    env[key] = [...options, 'noglob'].join(' ')
  }
  return env
}

const pluginGitShutdown = new AbortController()

/** Stops every running and later plugin Git call so no clone outlives the app. */
export function abortPluginGitForShutdown(): void {
  pluginGitShutdown.abort()
}

/** Runs system Git with argv-only invocation so credential helpers and SSH
 * remotes work without exposing an executable remote-helper surface. */
export async function runPluginGit(
  args: string[],
  cwd: string,
  signal?: AbortSignal,
  stdin?: string
): Promise<string> {
  const base = pluginGitEnv(args)
  const options = {
    cwd,
    timeout: PLUGIN_GIT_TIMEOUT_MS,
    signal: signal ? AbortSignal.any([signal, pluginGitShutdown.signal]) : pluginGitShutdown.signal,
    terminationBarrier: true
  }
  const run = async (env: NodeJS.ProcessEnv) => {
    const { stdout } = await gitExecFileAsync(args, {
      ...options,
      env,
      ...(stdin !== undefined ? { stdin } : {})
    })
    return stdout.trim()
  }
  const source = pluginGitNetworkSource(args)
  if (!source) {
    return run(base)
  }

  try {
    const { stdout } = await gitExecFileAsync(['ls-remote', '--get-url', '--', source], {
      ...options,
      env: base
    })
    const target = URL.parse(stdout.trim())
    if (target?.protocol !== 'https:') {
      return await run(base)
    }
    target.username = ''
    target.password = ''
    const resolved = await resolveConfiguredOrSystemProxyEnv(base, {
      client: 'git',
      targetUrls: [target.href],
      signal: options.signal
    })
    if (resolved.source === 'unsupported-system-proxy') {
      throw new Error(PLUGIN_GIT_PROXY_UNSUPPORTED)
    }
    const routes = [resolved.env ?? base, ...resolved.fallbackEnvs]
    const deadline = Date.now() + PLUGIN_GIT_TIMEOUT_MS
    for (const [index, route] of routes.entries()) {
      options.signal.throwIfAborted()
      const remaining = deadline - Date.now()
      if (remaining <= 0) {
        throw new GitCommandTimeoutError(PLUGIN_GIT_TIMEOUT_MS)
      }
      options.timeout = Math.ceil(remaining / (routes.length - index))
      try {
        return await run(route)
      } catch (error) {
        if (index + 1 === routes.length || options.signal.aborted || !retryPluginGitProxy(error)) {
          throw error
        }
      }
    }
    throw new Error('Git download failed')
  } catch (error) {
    // Install results and Electron IPC carry only the message across the process boundary.
    if (error instanceof GitCommandTimeoutError) {
      error.message = PLUGIN_GIT_TIMEOUT_CODE
    } else if (
      /proxy.*@|:\/\/[^/\s]+@|proxy-authorization:/i.test(readGitCommandFailureText(error))
    ) {
      throw new Error(retryPluginGitProxy(error) ? PLUGIN_GIT_PROXY_FAILED : 'Git download failed')
    }
    throw error
  }
}

function pluginGitNetworkSource(args: string[]): string | undefined {
  const command = args[findGitSubcommandIndex(args)]
  if (command === 'fetch') {
    return 'origin'
  }
  if ((command !== 'clone' && command !== 'ls-remote') || args.includes('--get-url')) {
    return undefined
  }
  const separator = args.indexOf('--')
  return separator === -1 ? undefined : args[separator + 1]
}

function retryPluginGitProxy(error: unknown): boolean {
  if (error instanceof GitCommandTimeoutError) {
    return true
  }
  const detail = readGitCommandFailureText(error)
  if (/\b40[137]\b|authentication|access denied/i.test(detail)) {
    return false
  }
  return /failed to connect|could not resolve proxy|proxy connect aborted|connect tunnel failed|proxy connection|connection refused|connection timed out|cannot complete socks5 connection/i.test(
    detail
  )
}
