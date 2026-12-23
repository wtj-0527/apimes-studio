import type { AutomaticUpdateMode } from './automatic-update-mode'
import type { UpdateStatus } from './update-status-types'

export const cardActions = ['update', 'cancel', 'retry', 'dismiss', 'snooze', 'skipDelay'] as const
export type CardAction = (typeof cardActions)[number]
export type CardRequest = { action: CardAction; revision: string; runtimeId: string }
export type UpdateCardSnapshot = {
  revision: string
  restartVersion?: string
  impact: { chats: number; terminals: number } | null
  mode: AutomaticUpdateMode
  preferences?: { mode: 'editable' | 'disabled' | 'forced' | 'minimum'; delayLocked: boolean }
  delayDays: number
  dismissed: boolean
  actions: CardAction[]
}

export function canCheckForUpdates(status: UpdateStatus, restartVersion?: string): boolean {
  return (
    !restartVersion &&
    status.state !== 'checking' &&
    status.state !== 'downloading' &&
    !(
      status.state === 'downloaded' &&
      (status.installing || status.teamRestart?.phase === 'countdown')
    )
  )
}

export function updateCardActions(status: UpdateStatus, canSkipDelay: boolean): CardAction[] {
  const required = status.requiredByTeam || status.requiredByOrca
  switch (status.state) {
    case 'available':
      return status.externallyManaged ? [] : required ? ['update'] : ['update', 'dismiss']
    case 'downloading':
      return required ? [] : ['cancel', 'retry']
    case 'downloaded': {
      if (status.installing) {
        return []
      }
      const restart = status.teamRestart
      if (restart?.phase === 'manual') {
        return []
      }
      return restart?.phase === 'ready' && Date.now() < restart.deadlineAt
        ? ['update', 'snooze']
        : ['update']
    }
    case 'not-available':
      return status.delayedUpdate && canSkipDelay ? ['skipDelay'] : []
    case 'error':
      return status.retryable === false || status.recovery ? [] : ['retry']
    case 'idle':
    case 'checking':
      return []
  }
}

export function cardRestarts(status: UpdateStatus, action: CardAction | 'check'): boolean {
  return (
    action === 'update' ||
    (action === 'retry' &&
      status.state === 'error' &&
      (status.retryAction === 'install' || status.failurePhase === 'download'))
  )
}

type Translate = (key: string, fallback: string, params?: Record<string, string | number>) => string
export function updateImpactText(impact: UpdateCardSnapshot['impact'], t: Translate): string {
  if (impact?.chats === 0 && impact.terminals === 0) {
    return t(
      'studioUpdate.noImpact',
      'Restarting will not interrupt running sessions or terminals.'
    )
  }
  return impact
    ? t(
        'studioUpdate.impact',
        'Restarting is expected to interrupt {{chats}} sessions and {{terminals}} terminals.',
        impact
      )
    : t(
        'studioUpdate.unknown',
        'Could not determine which sessions and terminals will be interrupted.'
      )
}
export function needsRestartConfirmation(impact: UpdateCardSnapshot['impact']): boolean {
  return !impact || impact.chats + impact.terminals > 0
}
export function updateRestartLabel(t: Translate): string {
  return t('studioUpdate.restart', 'Update and restart')
}

export function heldRestartText(t: Translate): string {
  return t('studioUpdate.held', 'Restart paused. Review the affected sessions and terminals.')
}
export function delayedUpdateText(version: string, availableAt: string, t: Translate): string {
  return t('studioUpdate.delayed', '{{version}} available on {{date}}', {
    version,
    date: new Date(availableAt).toLocaleString()
  })
}
