export type QueuedMessageCardHold =
  /** Plainly queued, also behind an open question: the question already says the agent waits. */
  | 'turn'
  /** The header owns queue-wide pause wording; answering a prompt does not resume draining. */
  | 'queue-paused'
  | 'paused'
  | 'returned'
  /** Still in flight to the host: not editable yet, while Send now and Delete arm for settlement. */
  | 'sending'
export type QueuedMessageCardSession = {
  queuePaused?: boolean
  agentWorking?: boolean
  /** The next message selected by a live host while only background work is running. */
  nextWhileMonitoring?: string | null
  /** The chat's current agent, used to tag cards that will switch to another agent. */
  chatAgent?: string
  /** Draw a steer on its way into the running turn as the person's message, not as a card. */
  steersInTranscript?: true
}
