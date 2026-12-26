import type { NativeChatSignIn, NativeChatHostSetup } from './native-chat-host-setup'

const SIGN_IN_FAILURE_KINDS: ReadonlySet<string> = new Set([
  'notSignedIn',
  'claudeAccountFolderMissing'
])

export function isNativeChatSignInFailureKind(
  kind: string | undefined,
  signIn?: NativeChatSignIn | null
): boolean {
  // The current no-model producer names /login; recheck this if another dialect adopts the kind.
  return (
    kind !== undefined &&
    (SIGN_IN_FAILURE_KINDS.has(kind) ||
      (kind === 'modelNotSelected' && Boolean(signIn?.loginCommand)))
  )
}

/** Whether a later successful turn resolved the setup failure this row reports. */
export function isNativeChatFailureRowResolved(
  setup: NativeChatHostSetup | null,
  rowId: string | undefined
): boolean {
  return (
    rowId !== undefined &&
    setup?.unresolvedFailureRows !== undefined &&
    !setup.unresolvedFailureRows.has(rowId)
  )
}
