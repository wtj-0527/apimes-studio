import { z } from 'zod'
import { lazyZodSchema } from '../../../../schema/lazy-zod-schema'
import { orcaFileName } from '../../../../branding/mes-machine-names'

export const CLAUDE_AGENT_VIEW_PATH = '/claude/agent-view'
export const CLAUDE_AGENT_VIEW_RELAY_METHOD = 'agent_hook.claudeAgentView'
// Mes fork layer: `apimes-studio-agent-view` in APIMes Studio (mes-machine-names.ts); the command
// and marker an earlier build left are moved over by agent-view-legacy-names.ts.
export const CLAUDE_AGENT_VIEW_COMMAND = orcaFileName('orca-agent-view')
export const CLAUDE_AGENT_VIEW_PLUGIN = orcaFileName('orca-agent-view')
/** Orca's name: the retired skills folder, and the command an earlier APIMes Studio build bound. */
export const CLAUDE_AGENT_VIEW_LEGACY_NAME = 'orca-agent-view'
export const CLAUDE_AGENT_VIEW_SUBSCRIBE = 'terminal.subscribeClaudeAgentViews'

export const ClaudeAgentViewObservation = lazyZodSchema(() =>
  z.object({
    agentId: z.string().min(1).max(256).optional(),
    revision: z.number().int().nonnegative()
  })
)
export const ClaudeAgentViewSnapshot = lazyZodSchema(() =>
  z.array(
    z.object({
      paneKey: z.string(),
      sessionId: z.string(),
      agentId: z.string().optional()
    })
  )
)
export type ClaudeAgentViewSnapshot = z.infer<typeof ClaudeAgentViewSnapshot>

export function normalizeClaudeAgentViewChord(chord: string): string {
  return chord
    .toLowerCase()
    .replace(/control/g, 'ctrl')
    .replace(/option|opt/g, 'alt')
    .trim()
    .split(/\s+/)
    .map((stroke) => stroke.split('+').sort().join('+'))
    .join(' ')
}

export const CLAUDE_AGENT_VIEW_SHORTCUTS = [
  { chord: 'ctrl+alt+g', input: '\u001b[103;7u' },
  { chord: 'ctrl+alt+h', input: '\u001b[104;7u' },
  { chord: 'ctrl+alt+v', input: '\u001b[118;7u' }
] as const

export type ClaudeAgentViewResult = {
  status: 'viewed' | 'unsupported' | 'busy' | 'permission' | 'unavailable' | 'denied' | 'timeout'
  reason?: string
}

export type ClaudeAgentViewSettings = { claudeSubagentNavigationEnabled?: boolean }
