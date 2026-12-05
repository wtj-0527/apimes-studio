import { APIMES_STUDIO_AGENT_SESSION_ID_ENV } from '../../../../shared/agent-session/lifecycle/launch/agent-session-caller-env'
import { CLAUDE_HOOK_PLUGIN_DIR_ENV } from '../../../../shared/agent-hook-listener/providers/claude/claude-hook-plugin'
import { APIMES_STUDIO_STRUCTURED_SESSION_ENV } from '../../../../shared/agent-launch/environment/structured-session-marker'
import {
  APIMES_STUDIO_SCRUB_SAFE_LAUNCH_ENV,
  APIMES_STUDIO_SCRUB_SAFE_PANE_ENV
} from '../../../../shared/agent-hook-listener/transport/agent-hook-scrub-safe-env'

export const AGENT_HOOK_RUNTIME_ENV_KEYS = [
  'APIMES_STUDIO_AGENT_HOOK_PORT',
  'APIMES_STUDIO_AGENT_HOOK_TOKEN',
  'APIMES_STUDIO_AGENT_HOOK_ENV',
  'APIMES_STUDIO_AGENT_HOOK_VERSION',
  'APIMES_STUDIO_AGENT_HOOK_TRANSPORT',
  'APIMES_STUDIO_AGENT_HOOK_ENDPOINT',
  CLAUDE_HOOK_PLUGIN_DIR_ENV,
  // Remove the reverted inherited path still present in older PTYs (#2778).
  'APIMES_STUDIO_CLAUDE_AGENT_STATUS_SETTINGS'
] as const

export const AGENT_PANE_HOOK_ENV_KEYS = [
  'APIMES_STUDIO_PANE_KEY',
  'APIMES_STUDIO_TAB_ID',
  'APIMES_STUDIO_WORKTREE_ID',
  'APIMES_STUDIO_AGENT_LAUNCH_TOKEN',
  APIMES_STUDIO_SCRUB_SAFE_PANE_ENV,
  APIMES_STUDIO_SCRUB_SAFE_LAUNCH_ENV,
  ...AGENT_HOOK_RUNTIME_ENV_KEYS
] as const

// Inherited structured-session IDs would make every pane claim the parent orchestration caller.
export const APIMES_STUDIO_AGENT_SESSION_CALLER_ENV_KEYS = [
  APIMES_STUDIO_AGENT_SESSION_ID_ENV,
  APIMES_STUDIO_STRUCTURED_SESSION_ENV
] as const
