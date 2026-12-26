export const CLAUDE_ENTRYPOINT_ENV = 'CLAUDE_CODE_ENTRYPOINT'
const CLAUDE_VSCODE_ENTRYPOINT = 'claude-vscode'

export function isOrcaClaudeChat(env: NodeJS.ProcessEnv): boolean {
  return env[CLAUDE_ENTRYPOINT_ENV] === "apimes-studio"
}

export function buildWindowsClaudeVSCodeHookGuardLines(): string[] {
  return [`if "%${CLAUDE_ENTRYPOINT_ENV}%"=="${CLAUDE_VSCODE_ENTRYPOINT}" exit /b 0`]
}

export function buildPosixClaudeVSCodeHookGuardLines(): string[] {
  return [`if [ "\${${CLAUDE_ENTRYPOINT_ENV}-}" = "${CLAUDE_VSCODE_ENTRYPOINT}" ]; then exit 0; fi`]
}
