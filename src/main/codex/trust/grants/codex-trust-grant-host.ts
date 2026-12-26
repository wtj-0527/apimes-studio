import { windowsSystem32Binary } from '@orca/process-host/windows-system-binary'
import { CODEX_SHORT_LIVED_PROBE_APP_SERVER_ARGS } from '../../../codex-cli/codex-read-only-app-server-args'
import { buildWslCodexAppServerArgs } from '../../../codex-cli/wsl-codex-command'
import type { CodexHookTrustGrantRequest } from '../../app-server/codex-app-server-client'
import {
  binaryStampsMatch,
  readCodexTrustGrantLedgerHome,
  type CodexTrustGrantBinaryStamp,
  type CodexTrustGrantLedgerHome
} from './codex-trust-grant-ledger'
import { buildWslCodexBinaryStamp } from '../../../codex-cli/wsl-codex-binary-stamp'

// Allow cold-distro and login-shell startup while bounding launch preparation.
const WSL_GRANT_TIMEOUT_MS = 30_000

/** Only WSL runs a grant session; native homes approve with the hash Codex lists. */
export type CodexTrustGrantHost = { kind: 'wsl'; distro: string; linuxRuntimeHome: string }

type CodexTrustGrantRequestInput = {
  runtimeHomePath: string
  managedCommand: string
  expectedTrustKeys: string[]
}

export type ResolvedCodexTrustGrantHost = {
  binaryStamp: CodexTrustGrantBinaryStamp | null
  buildRequest: (input: CodexTrustGrantRequestInput) => CodexHookTrustGrantRequest
}

export async function resolveCodexTrustGrantHost(
  host: CodexTrustGrantHost
): Promise<ResolvedCodexTrustGrantHost> {
  const binaryStamp = await buildWslCodexBinaryStamp(host.distro)
  return {
    binaryStamp,
    buildRequest: (input) => ({
      invocation: {
        command: windowsSystem32Binary('wsl.exe'),
        // The guest resolves codex; a host CLI path cannot identify it.
        cliPath: null,
        codexVersion: binaryStamp?.version ?? null,
        args: buildWslCodexAppServerArgs(
          host.distro,
          host.linuxRuntimeHome,
          CODEX_SHORT_LIVED_PROBE_APP_SERVER_ARGS
        ),
        timeoutMs: WSL_GRANT_TIMEOUT_MS
      },
      hooksListCwd: host.linuxRuntimeHome,
      expectedTrustKeys: input.expectedTrustKeys,
      managedCommand: input.managedCommand
    })
  }
}

export function readCodexTrustGrantLedgerHomeMatchingStamp(
  runtimeHomePath: string,
  currentStamp: CodexTrustGrantBinaryStamp | null
): CodexTrustGrantLedgerHome | null {
  const home = readCodexTrustGrantLedgerHome(runtimeHomePath)
  return home && binaryStampsMatch(home.binary, currentStamp) ? home : null
}
