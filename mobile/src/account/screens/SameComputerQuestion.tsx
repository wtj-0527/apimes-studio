import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { KeyedBottomDrawer } from '../../components/bottom-drawer/keyed-bottom-drawer'
import { ConfirmContent } from '../../components/sheets/ConfirmModal'
import type { StoredHostProfile } from '../../host-catalog/host-profile'
import { joinsSignIn } from '../../host-catalog/same-host'
import { seenWorkspaces } from '../../host-screen/catalog/seen-workspaces'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import type { ConnectionState } from '../../transport/connection/connection-state'
import { phoneComputers, type HostsSeen, type SameQuestion } from '../computers/phone-computers'

/** Asks whether an old offline entry and one that connects are the same computer. */
export function SameComputerContent({
  old,
  kept,
  joinsSignIn,
  onAnswer,
  onClose
}: {
  old: string
  kept: string
  /** The old entry was paired by code, and the one to keep came with the sign-in. */
  joinsSignIn: boolean
  onAnswer: (yes: boolean) => void
  /** Runs after either answer too. */
  onClose: () => void
}) {
  const t = useMobileTranslation()
  return (
    <ConfirmContent
      title={t('account.open.sameTitle', 'Is this the same computer?')}
      message={[
        t('account.open.sameOld', 'Old entry: {{name}} (offline)', { name: old }),
        t('account.open.sameKept', 'Entry to keep: {{name}} (connected)', { name: kept }),
        t(
          'account.open.sameMoves',
          'If you gave the entry to keep a name, that name stays. Otherwise the old entry’s is used. The old entry’s drafts are listed on Home, where you can copy or delete them. Some saved before the app was updated, such as file edits, pull request titles and descriptions, and comments, may not be listed, and may be lost if their workspace is gone. Pinned bots move over.'
        ),
        joinsSignIn
          ? t(
              'account.open.sameSignIn',
              'The entry to keep came with your APIMes sign-in. When you sign out, this computer and the old entry’s drafts are removed from this phone.'
            )
          : ''
      ]}
      confirmLabel={t('account.open.sameMerge', 'Yes, merge')}
      cancelLabel={t('account.open.sameNot', 'No')}
      onConfirm={() => onAnswer(true)}
      onCancelPress={() => onAnswer(false)}
      onCancel={onClose}
    />
  )
}

// Put away without an answer, a question waits for the next launch.
const putAway = new Set<string>()
// Who is signed in and how each came here decide what is asked.
const pairOf = ({ kept, old, signIn }: SameQuestion) =>
  JSON.stringify([kept.hostId, kept.openedBy, old.hostId, old.openedBy, signIn])

/** Asks once about two entries on this phone that may be one computer, as its rows show them, and goes
 *  on with a merge that was broken off. */
export function useSameComputerQuestion(
  hosts: readonly Pick<StoredHostProfile, 'id' | 'merging'>[],
  states: Readonly<Record<string, ConnectionState>>,
  isShown: boolean
): ReactNode {
  const queryClient = useQueryClient()
  const { computers, list } = useSyncExternalStore(
    phoneComputers.subscribe,
    phoneComputers.getState
  )
  const [question, setQuestion] = useState<SameQuestion | null>(null)
  // A merge checks again as it is written, so it reads the rows as they are then.
  const latest = useRef(states)
  const seen = useMemo(
    (): HostsSeen => ({
      isConnected: (id) => latest.current[id] === 'connected',
      isAway: (id) => latest.current[id] === 'disconnected' || latest.current[id] === 'auth-failed',
      workspacesOf: (id) => seenWorkspaces(queryClient, id)
    }),
    [queryClient]
  )
  useEffect(() => {
    latest.current = states
    if (isShown && hosts.some(({ merging }) => merging)) {
      void phoneComputers.resumeMerges(seen).catch(() => {})
    }
    if (!isShown || hosts.length < 2) {
      return undefined
    }
    let isStale = false
    void phoneComputers
      .sameQuestion(seen)
      .then((found) => {
        if (!isStale) {
          // One that no longer holds closes by itself.
          setQuestion(found && !putAway.has(pairOf(found)) ? found : null)
        }
      })
      .catch(() => {})
    return () => {
      isStale = true
    }
  }, [computers, hosts, isShown, list, seen, states])
  const close = (shown: SameQuestion) => {
    putAway.add(pairOf(shown))
    setQuestion(null)
  }
  const answer = async (shown: SameQuestion, yes: boolean) => {
    if (!yes) {
      await phoneComputers.keepApart(shown)
    } else if (!(await phoneComputers.merge(shown, seen))) {
      // Nothing was merged, so it may be asked again once it holds.
      putAway.delete(pairOf(shown))
    }
  }
  return (
    <KeyedBottomDrawer sheet={question} sheetKey={pairOf} onClose={close}>
      {(shown) => (
        <SameComputerContent
          old={shown.old.name}
          kept={shown.kept.name}
          joinsSignIn={joinsSignIn(shown)}
          onAnswer={(yes) => void answer(shown, yes).catch(() => {})}
          onClose={() => close(shown)}
        />
      )}
    </KeyedBottomDrawer>
  )
}
