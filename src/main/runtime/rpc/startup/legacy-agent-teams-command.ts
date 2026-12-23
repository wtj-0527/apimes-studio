import { isApimesForkActive } from '../../../../shared/branding/apimes-fork-mode'

// Only the generated Teams invocation in create requests, never PTY input or arbitrary shell lines.
const legacyHead =
  /^([ \t]*(?:(?:env[ \t]+)?(?:[A-Za-z_]\w*=(?:'[^'\n]*'|"[^"\n]*"|[\w./:@%+-]*)[ \t]+)+)?(?:&[ \t]+)?)(['"]?)orca(?:-ide)?\2(?=[ \t]+claude-teams(?:[ \t]|$))/

export function agentStartupCommand(request: {
  command?: string
  launchAgent?: string
  launchConfig?: { agentCommand?: string }
}): string | undefined {
  const { command, launchAgent, launchConfig } = request
  if (!isApimesForkActive() || launchAgent !== 'claude-agent-teams' || launchConfig?.agentCommand) {
    return command
  }
  return command?.replace(legacyHead, '$1$2apimes$2')
}
