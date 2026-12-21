import { runProcess } from '@orca/process-host'
import { windowsSystem32Binary } from '@orca/process-host/windows-system-binary'
import { resolveWslInteropSpawnCwdAsync } from '../wsl/execution/wsl-interop-spawn-directory'
import { buildWslCodexIdentityProbe, WSL_CODEX_AVAILABILITY_TIMEOUT_MS } from './wsl-codex-command'

export async function buildWslCodexBinaryStamp(
  distro: string
): Promise<{ kind: 'wsl'; distro: string; path: string; version: string } | null> {
  try {
    // Resolve the guest CLI path and version without requiring UNC access.
    const probe = buildWslCodexIdentityProbe(distro)
    const result = await runProcess({
      program: windowsSystem32Binary('wsl.exe'),
      args: probe.args,
      cwd: await resolveWslInteropSpawnCwdAsync(),
      timeoutMs: WSL_CODEX_AVAILABILITY_TIMEOUT_MS
    })
    if (result.code !== 0 || result.timedOut) {
      return null
    }
    // Strip login-shell banners before parsing positional identity fields.
    const output = probe.readStdout(result.stdout)
    if (output === null) {
      return null
    }
    const lineBreak = output.indexOf('\n')
    const path = lineBreak === -1 ? '' : output.slice(0, lineBreak).trim()
    const version = lineBreak === -1 ? '' : output.slice(lineBreak + 1).trim()
    return path && version ? { kind: 'wsl', distro, path, version } : null
  } catch {
    return null
  }
}
