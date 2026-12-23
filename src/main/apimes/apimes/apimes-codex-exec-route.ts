// APIMes fork layer (docs/apimes/FORK.md): the APIMes routing for a one-off `codex exec` outside the
// agent launch settings (avatar generation), so it runs on the same account as Codex's chats.
import { resolveTuiAgentLaunchEnv } from '../../../shared/agent-launch/choices/tui-agent-launch-defaults'
import {
  APIMES_KEY_ENV,
  apimesBaseUrl,
  apimesCodexArgs
} from '../../../shared/apimes/apimes/apimes-agent-routing'
import type { GlobalSettings } from '../../../shared/settings/global-settings-types'
import { apimesStatus } from './apimes-routing-settings'

export type ApimesCodexExecRoute = { args: string[]; env: Record<string, string> }

/** Null when Codex is not routed to APIMes and so runs on its own login. */
export function apimesCodexExecRoute(
  settings: GlobalSettings,
  baseUrl = apimesBaseUrl()
): ApimesCodexExecRoute | null {
  const key = resolveTuiAgentLaunchEnv('codex', settings)[APIMES_KEY_ENV]
  const { connected, codexRouted } = apimesStatus(settings, baseUrl)
  return connected && codexRouted && key
    ? { args: apimesCodexArgs(baseUrl).split(' '), env: { [APIMES_KEY_ENV]: key } }
    : null
}
