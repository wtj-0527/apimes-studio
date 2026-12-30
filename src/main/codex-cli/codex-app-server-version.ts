import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runProcess } from '@orca/process-host'
import { orcaFileName } from '../../shared/branding/apimes-machine-names'
import { removeTree } from '../../shared/file-write/windows-transient-lock-removal'
import { CODEX_ORIGINATOR_OVERRIDE_ENV } from '../../shared/agent-launch/startup/parent-agent-session-env'
import { deleteEnvKeys } from '../../shared/runtime/install-sibling-require'
import { withCliRuntimeOnPathAsync } from '../../shared/shell/command-resolution/node-cli-command-async-resolution'
import { buildWslCodexBinaryStamp } from './wsl-codex-binary-stamp'

export const CODEX_VERSION_SCRATCH_PREFIX = orcaFileName('orca-codex-version-')

type CodexCliCommand = {
  program: string
  prefixArgs?: readonly string[]
  cwd?: string
  env?: NodeJS.ProcessEnv
  timeoutMs?: number
}

export async function codexAppServerVersion(
  input: CodexCliCommand,
  wslDistro?: string
): Promise<string | null> {
  return wslDistro
    ? ((await buildWslCodexBinaryStamp(wslDistro))?.version ?? null)
    : codexCliOutput(input, ['--version'])
}

/** What a command that only prints wrote, or null when it failed. */
export async function codexCliOutput(
  input: CodexCliCommand,
  args: readonly string[]
): Promise<string | null> {
  // Even --version creates tmp/arg0 in CODEX_HOME.
  let scratchHome
  try {
    scratchHome = await mkdtemp(join(tmpdir(), CODEX_VERSION_SCRATCH_PREFIX))
    const env = { ...(input.env ?? process.env) }
    deleteEnvKeys(env, [CODEX_ORIGINATOR_OVERRIDE_ENV, 'CODEX_HOME'])
    env.CODEX_HOME = scratchHome
    const result = await runProcess({
      program: input.program,
      args: [...(input.prefixArgs ?? []), ...args],
      cwd: input.cwd,
      env: await withCliRuntimeOnPathAsync(input.program, env, {
        skipWindowsAppExecutionAliases: true
      }),
      timeoutMs: input.timeoutMs ?? 5000,
      maxOutputBytes: 16_384,
      killOnOutputLimit: true,
      terminationBarrier: true
    })
    return (result.code === 0 && result.stdout.trim()) || null
  } catch {
    return null
  } finally {
    if (scratchHome) {
      await removeTree(scratchHome).catch(() => {})
    }
  }
}
