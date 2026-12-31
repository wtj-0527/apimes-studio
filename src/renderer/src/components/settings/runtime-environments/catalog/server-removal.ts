export type ServerRemovalState = {
  active: boolean
  /** Web already forgot this default server, so removing it may clear the default too. */
  clearDefault?: boolean
  managed: boolean
  offline: boolean
  serverReplaced: boolean
  onSwitchLocal?: () => Promise<boolean>
  onManagedRemove?: (action: 'stop' | 'forget') => Promise<boolean>
  onRemove: () => Promise<boolean>
  onReconnect: () => Promise<boolean>
}

export function serverRemovalStep(state: ServerRemovalState) {
  if (state.clearDefault) {
    return 'remove'
  }
  if (state.active) {
    return state.onSwitchLocal ? 'switch' : 'blocked'
  }
  if (!state.managed) {
    return 'remove'
  }
  if (!state.onManagedRemove) {
    return 'desktop'
  }
  if (state.serverReplaced) {
    return 'replaced'
  }
  return state.offline ? 'forget' : 'stop'
}

export async function advanceServerRemoval(
  state: ServerRemovalState,
  reconnect = false
): Promise<'continue' | 'failed' | 'removed'> {
  const step = serverRemovalStep(state)
  if (reconnect) {
    return step === 'forget' && (await state.onReconnect()) ? 'continue' : 'failed'
  }
  switch (step) {
    case 'switch':
      return (await state.onSwitchLocal?.()) ? 'continue' : 'failed'
    case 'stop':
      return (await state.onManagedRemove?.('stop')) ? 'removed' : 'failed'
    case 'replaced':
    case 'forget':
      return (await state.onManagedRemove?.('forget')) ? 'removed' : 'failed'
    case 'remove':
      return (await state.onRemove()) ? 'removed' : 'failed'
    case 'blocked':
    case 'desktop':
      return 'failed'
  }
}
