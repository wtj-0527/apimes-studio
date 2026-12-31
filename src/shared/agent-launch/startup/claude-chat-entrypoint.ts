export const CLAUDE_ENTRYPOINT_ENV = 'CLAUDE_CODE_ENTRYPOINT'
// Chats keep the identity Claude's SDK gives them, so requests carry no app name.
const CLAUDE_SDK_ENTRYPOINT = 'sdk-ts'
const CLAUDE_VSCODE_ENTRYPOINT = 'claude-vscode'

export function isOrcaClaudeChat(env: NodeJS.ProcessEnv): boolean {
  return env[CLAUDE_ENTRYPOINT_ENV] === CLAUDE_SDK_ENTRYPOINT
}

export function buildWindowsClaudeVSCodeHookGuardLines(): string[] {
  return [`if "%${CLAUDE_ENTRYPOINT_ENV}%"=="${CLAUDE_VSCODE_ENTRYPOINT}" exit /b 0`]
}

export function buildPosixClaudeVSCodeHookGuardLines(): string[] {
  return [`if [ "\${${CLAUDE_ENTRYPOINT_ENV}-}" = "${CLAUDE_VSCODE_ENTRYPOINT}" ]; then exit 0; fi`]
}
