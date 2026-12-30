import { deleteEnvKeys } from '../../../shared/runtime/install-sibling-require'
import { ownCodexLogDir } from './codex-app-server-log-dir'
import { codexAppServerVersion } from '../../codex-cli/codex-app-server-version'
import {
  resolveProviderChildEnv,
  type ProviderProcessLaunch
} from '../../provider-process/provider-process-launch'
import {
  CODEX_ORIGINATOR_OVERRIDE_ENV,
  processEnvWithoutAgentSession
} from '../../../shared/agent-launch/startup/parent-agent-session-env'
import { withCliRuntimeOnPathAsync } from '../../../shared/shell/command-resolution/node-cli-command-async-resolution'

export type CodexAppServerLaunch = ProviderProcessLaunch & {
  prefixArgs?: readonly string[]
  /** What the launch's `codex --version` reported, when its caller already read it. */
  codexVersion?: string | null
}

export async function prepareCodexConnection(input: CodexAppServerLaunch, initialize: boolean) {
  const launch = {
    ...input,
    envToDelete: [...(input.envToDelete ?? []), CODEX_ORIGINATOR_OVERRIDE_ENV]
  }
  if (input.env) {
    launch.env = { ...input.env }
    deleteEnvKeys(launch.env, [CODEX_ORIGINATOR_OVERRIDE_ENV])
  }
  const { codexVersion } = launch
  delete launch.codexVersion
  const version = initialize
    ? await codexAppServerVersion({
        program: launch.command,
        cwd: launch.cwd,
        prefixArgs: launch.prefixArgs,
        env: resolveProviderChildEnv(launch, process.env)
      })
    : null
  const own = await ownCodexLogDir(launch, codexVersion ?? version)
  if (own) {
    launch.args = own.args
  }
  return { launch, version, logDir: own?.logDir }
}

export type CodexAppServerInvocation = {
  command: string
  args: string[]
  codexVersion?: string | null
  prefixArgs?: readonly string[]
  wslDistro?: string
  cwd?: string
  /** Pair the CLI with its Node runtime. Read-only probes can supply asynchronous pairing. */
  cliPath: string | null | ((env: NodeJS.ProcessEnv) => Promise<NodeJS.ProcessEnv>)
  /** Overlay applied on top of the inherited environment (e.g. CODEX_HOME). */
  env?: Record<string, string>
  /** Keys stripped after the overlay, e.g. CODEX_HOME when targeting the real ~/.codex. */
  envToDelete?: readonly string[]
  timeoutMs: number | null
  signal?: AbortSignal
  experimentalApi?: boolean
  /** Kill unsupervised plugin trees before stdin EOF; root exit leaves children behind and blocks tree killing. */
  treeKillOnFinish?: boolean
  allowHost?: boolean
  onNotification?: (method: string, params?: unknown) => void
}

export async function prepareCodexSession(invocation: CodexAppServerInvocation) {
  // Strip CODEX_HOME after the overlay so default-home grants target the real ~/.codex.
  const childEnv = resolveProviderChildEnv(invocation, processEnvWithoutAgentSession())
  const pairedEnv =
    typeof invocation.cliPath === 'function'
      ? await invocation.cliPath(childEnv)
      : (invocation.cliPath && (await withCliRuntimeOnPathAsync(invocation.cliPath, childEnv))) ||
        childEnv
  invocation.signal?.throwIfAborted()
  deleteEnvKeys(pairedEnv, [CODEX_ORIGINATOR_OVERRIDE_ENV])
  const version =
    invocation.codexVersion === undefined
      ? await codexAppServerVersion(
          {
            program: invocation.command,
            prefixArgs: invocation.prefixArgs,
            cwd: invocation.cwd,
            env: pairedEnv
          },
          invocation.wslDistro
        )
      : invocation.codexVersion
  invocation.signal?.throwIfAborted()
  return { pairedEnv, version }
}
