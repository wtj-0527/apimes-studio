// turn names its owning journal turn key; thread has no owning turn and includes turn records themselves.
export type AgentJournalTurnScope =
  | { kind: 'turn'; turnItemId: string }
  /** `turnItemId`: the turn a card was raised during. The turn doesn't own it, so it never folds. */
  | { kind: 'thread'; turnItemId?: string }
  /** The available source cannot identify the owning native turn. */
  | { kind: 'unknown' }
