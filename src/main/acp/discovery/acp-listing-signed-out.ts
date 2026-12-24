import type { AcpDialect } from '../acp-dialects/acp-dialect'
import { isAcpAuthRequiredCodeError } from '../protocol/acp-session-call'
import { acpAuthenticationRequired } from '../turns/acp-prompt-failure'
import { AgentModelCatalogUnavailableError } from '../../native-chat/agent-model-catalog/agent-model-catalog-unavailable'
import { AgentModelCatalogProbeError } from '../../native-chat/agent-model-catalog/agent-model-catalog-probe-runner'

// A listing often reaches a signed-out server before any chat sends; telling the spec lets a chat
// offer its sign-in choices without a failed send first.
export const signedOutAsUnavailable =
  (dialect: AcpDialect, answerSignIn?: (signedIn: boolean) => void) => (error: unknown) => {
    missingCliAsUnavailable(error)
    if (!(
      isAcpAuthRequiredCodeError(error, dialect.nonAuthServerError) ||
      acpAuthenticationRequired(dialect, error)
    )) {
      throw error
    }
    answerSignIn?.(false)
    throw new AgentModelCatalogUnavailableError({ reason: 'notSignedIn' })
  }

// APIMes: a listing whose spawn proved the CLI absent says so, as Claude Code's does, so a chat of an
// agent that is not installed (MiMo Code, Kilo, …) offers Install as soon as it opens instead of
// staying empty until a send fails.
// Returns for any other error, so the caller goes on to its own checks.
export function missingCliAsUnavailable(error: unknown): void {
  if (error instanceof AgentModelCatalogProbeError && error.executableMissing) {
    throw new AgentModelCatalogUnavailableError({ reason: 'cliMissing' })
  }
}
