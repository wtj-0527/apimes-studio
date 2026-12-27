import { useEffect } from 'react'
import { translate } from '@/i18n/i18n'
import { useLanguageReadiness } from '@/i18n/language-readiness'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import {
  useConfirmationDialog,
  type ConfirmationDialogContextValue
} from '@/lib/confirmation/confirmation-dialog-context'
import type { PhoneApproval } from '#shared/apimes/phone-confirm'

function PhoneApprovalFacts({ phoneName, digits }: PhoneApproval): React.JSX.Element {
  const t = useTranslate()
  // The phone is signed in to this computer's own account: main refuses any other.
  const account = useAppStoreKey('orcaProfileAuthStatus', (status) => status?.cloud?.email)
  return (
    <div className="space-y-1">
      <p className="scrollbar-sleek max-h-20 overflow-y-auto text-sm font-medium wrap-anywhere">
        {phoneName ?? t('auto.components.mobile.phoneApproval.unnamed', 'Phone with no name')}
      </p>
      {account ? (
        <p className="text-xs text-muted-foreground wrap-anywhere">
          {t('auto.components.mobile.phoneApproval.account', 'Signed in as {{account}}', {
            account
          })}
        </p>
      ) : null}
      <p className="font-mono text-2xl font-semibold tabular-nums">{digits}</p>
    </div>
  )
}

/** Asks about one phone at a time, for as long as main still waits for that answer. */
function askInTurn(confirm: ConfirmationDialogContextValue): () => void {
  const api = window.api.mobile
  let showing: { requestId: string; close: AbortController } | null = null
  let stopped = false

  const ask = async (approval: PhoneApproval, close: AbortController): Promise<void> => {
    const allow = await confirm({
      title: translate(
        'auto.components.mobile.phoneApproval.title',
        'Allow this phone to connect?'
      ),
      description: translate(
        'auto.components.mobile.phoneApproval.description',
        'Make sure the phone shows the same number.'
      ),
      details: <PhoneApprovalFacts {...approval} />,
      confirmLabel: translate('auto.components.mobile.phoneApproval.allow', 'Allow'),
      cancelLabel: translate('auto.components.mobile.phoneApproval.decline', 'Decline'),
      surface: 'security',
      initialFocus: 'cancel',
      ignoresOpeningGesture: true,
      signal: close.signal
    })
    if (!close.signal.aborted) {
      await api.answerPhoneApproval({ requestId: approval.requestId, allow })
    }
  }

  const refresh = async (): Promise<void> => {
    const pending = await api.listPhoneApprovals()
    if (stopped) {
      return
    }
    if (showing && !pending.some(({ requestId }) => requestId === showing?.requestId)) {
      showing.close.abort()
      showing = null
    }
    const next = pending[0]
    if (!showing && next) {
      const close = new AbortController()
      const current = { requestId: next.requestId, close }
      showing = current
      // Main drops an answered phone from the list, which brings the next one here.
      ask(next, close).catch((error: unknown) => {
        console.error('Could not answer a waiting phone', error)
        if (showing === current) {
          showing = null
        }
      })
    }
  }

  const update = (): void => {
    refresh().catch((error: unknown) => console.error('Could not list waiting phones', error))
  }
  const unsubscribe = api.onPhoneApprovalsChanged(update)
  update()
  return () => {
    stopped = true
    unsubscribe()
    showing?.close.abort()
  }
}

export function PhoneApprovalPrompt(): null {
  const confirm = useConfirmationDialog()
  // The dialog keeps the words it opened with, so a phone already waiting at launch waits for them.
  const languageReady = useLanguageReadiness((state) => state.ready)
  useEffect(() => (languageReady ? askInTurn(confirm) : undefined), [confirm, languageReady])
  return null
}
