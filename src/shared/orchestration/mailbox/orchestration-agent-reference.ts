import { applyApimesAgentBrand, agentText, eitherAppName } from '../../branding/apimes-brand'
import { parseOrcaSessionAddress } from '../../agent-session/identity/orca-session-address'

export type OrchestrationAgentReference = {
  label: string
  address: string
  hostKey: string
  /** The agent's logo on its composer pill; never part of the sent text. */
  agentType?: string
}

export function isPublicOrchestrationAddress(address: string): boolean {
  return (
    /^(?:term_[a-zA-Z0-9_-]+|(?:dispatch|run):[a-zA-Z0-9_-]+)$/.test(address) ||
    parseOrcaSessionAddress(address) !== null
  )
}

export function printableAgentLabel(label: string): string {
  return [...label.replace(/[\r\n\u2028\u2029]/g, ' ')]
    .filter(
      (char) =>
        char.charCodeAt(0) >= 32 && !(char.charCodeAt(0) >= 127 && char.charCodeAt(0) <= 159)
    )
    .join('')
}

// Every printed reference carries this; a draft without it holds no agent reference.
const AGENT_REFERENCE_MARK = ' (Orca agent '

export function mayHoldAgentReferences(text: string): boolean {
  return eitherAppName(AGENT_REFERENCE_MARK).some((mark) => text.includes(mark))
}

/** Whether a saved draft reads as `current`, whichever name its references were saved in. */
export function sameAgentReferenceDraft(saved: string, current: string): boolean {
  const mark = applyApimesAgentBrand(AGENT_REFERENCE_MARK)
  return (
    saved.replaceAll(AGENT_REFERENCE_MARK, mark) === current.replaceAll(AGENT_REFERENCE_MARK, mark)
  )
}

export function agentReferenceToken(reference: OrchestrationAgentReference): string {
  return agentText`@${reference.label}${applyApimesAgentBrand(AGENT_REFERENCE_MARK)}${reference.address})`
}

/** The routing line a sent message ends with, one per mentioned agent. */
export function agentReferenceNote(label: string, address: string): string {
  // Escaped: bundlers can't escape a tagged template, and a raw dash makes the boot chunk two-byte.
  return agentText`[Orca agent "${label}": ${address} \u2014 message it with orca orchestration send --to ${address} --subject '<topic>' --body '<message>']`
}
