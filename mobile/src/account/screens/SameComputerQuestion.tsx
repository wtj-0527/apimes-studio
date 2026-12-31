import { useEffect, useState, type ReactNode } from 'react'
import { KeyedBottomDrawer } from '../../components/bottom-drawer/keyed-bottom-drawer'
import { ConfirmContent } from '../../components/sheets/ConfirmModal'
import type { StoredHostProfile } from '../../host-catalog/host-profile'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import type { ConnectionState } from '../../transport/connection/connection-state'
import { phoneComputers, type SameQuestion } from '../computers/phone-computers'

/** Asks whether a computer is the one an old offline entry named `name` stands for. */
export function SameComputerContent({
  name,
  onAnswer
}: {
  name: string
  onAnswer: (yes: boolean) => void
}) {
  const t = useMobileTranslation()
  return (
    <ConfirmContent
      title={t('account.open.sameTitle', 'Is this the same computer?')}
      message={t(
        'account.open.sameMessage',
        '{{name}} has an old offline entry. Merging keeps the one that connects, with its name, drafts and pins.',
        { name }
      )}
      confirmLabel={t('account.open.sameMerge', 'Yes, merge')}
      cancelLabel={t('account.open.sameNot', 'No')}
      onConfirm={() => onAnswer(true)}
      onCancel={() => onAnswer(false)}
    />
  )
}

// Put away without an answer, a question waits for the next launch.
const putAway = new Set<string>()
const pairOf = ({ hostId, earlier }: SameQuestion) => `${hostId}\n${earlier.hostId}`

/** Asks once about two entries on this phone that may be one computer, as its rows show them. */
export function useSameComputerQuestion(
  hosts: readonly Pick<StoredHostProfile, 'id'>[],
  states: Readonly<Record<string, ConnectionState>>,
  isShown: boolean
): ReactNode {
  const [question, setQuestion] = useState<SameQuestion | null>(null)
  useEffect(() => {
    if (!isShown || hosts.length < 2) {
      return undefined
    }
    let isStale = false
    const isAway = (id: string) => states[id] === 'disconnected' || states[id] === 'auth-failed'
    void phoneComputers
      .sameQuestion((id) => states[id] === 'connected', isAway)
      .then((found) => {
        // One being read stays, whatever its rows do meanwhile.
        if (!isStale && found && !putAway.has(pairOf(found))) {
          setQuestion((shown) => shown ?? found)
        }
      })
      .catch(() => {})
    return () => {
      isStale = true
    }
  }, [hosts, isShown, states])
  const close = () => {
    if (question) {
      putAway.add(pairOf(question))
    }
    setQuestion(null)
  }
  const answer = ({ hostId, publicKey, earlier }: SameQuestion, yes: boolean) => {
    close()
    // One that breaks off goes on by itself.
    void (
      yes
        ? phoneComputers.merge(hostId, earlier)
        : phoneComputers.keepApart({ publicKey }, earlier.hostId)
    ).catch(() => {})
  }
  return (
    <KeyedBottomDrawer sheet={question} sheetKey={pairOf} onClose={close}>
      {(shown) => (
        <SameComputerContent name={shown.earlier.name} onAnswer={(yes) => answer(shown, yes)} />
      )}
    </KeyedBottomDrawer>
  )
}
