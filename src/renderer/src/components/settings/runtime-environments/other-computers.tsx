import { useState } from 'react'
import { Laptop } from 'lucide-react'
import type { OtherComputer } from '#shared/apimes/desktop-remote'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { ServerRowStatusLabel } from '../host-rows/ServerListRow'
import { useDesktopFailure } from './desktop-failure'
import { RenewStudio } from './desktop-renew'
import { connectedNames } from './computer-display'
import { SignInAgain } from './sign-in-again'
import { useRuntimeServersPage } from './runtime-servers-page-context'
import { useConnectComputer, type ConnectingComputer } from './use-other-computers'

function ConnectFailure({
  name,
  error,
  onUseCode
}: {
  name: string
  error: string
  onUseCode: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const failure = useDesktopFailure(error, name)
  if (error === 'studio_plan_required') {
    return <RenewStudio />
  }
  if (error === 'trial_needed') {
    return (
      <p role="status" className="ms-6 text-xs wrap-anywhere">
        {failure}
      </p>
    )
  }
  return (
    <div role="alert" className="ms-6 space-y-1 text-xs">
      <p className="text-destructive wrap-anywhere">{failure}</p>
      <Button type="button" variant="link-muted" size="inlineText" onClick={onUseCode}>
        {t('desktopAccess.useCode', 'Use a pairing code')}
      </Button>
    </div>
  )
}

/** Asked before a computer takes the place of an offline one: a copied computer looks the same. */
function SameComputerQuestion({
  name,
  onAnswer
}: {
  name: string
  onAnswer: (same: boolean) => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div role="group" className="ms-6 space-y-2 text-xs">
      <p className="wrap-anywhere">
        {t(
          'desktopAccess.sameComputer',
          'Is this the same computer as “{{name}}”, which is offline? If so, it takes over that entry.',
          { name }
        )}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="xs" variant="outline" onClick={() => onAnswer(true)}>
          {t('desktopAccess.sameYes', 'Same computer')}
        </Button>
        <Button type="button" size="xs" variant="outline" onClick={() => onAnswer(false)}>
          {t('desktopAccess.sameNo', 'Another computer')}
        </Button>
      </div>
    </div>
  )
}

/** The rows alone, as a fixture shows them. */
export function OtherComputerRows({
  computers,
  trial,
  current,
  asking = null,
  signInAgain,
  onConnect,
  onCancel,
  onUseCode,
  onSignedIn
}: {
  computers: readonly OtherComputer[]
  trial: boolean
  current: ConnectingComputer | null
  /** The computer whose person is asked whether it is the offline one. */
  asking?: string | null
  /** Set when only a new sign-in here can connect: the computers it would disconnect. */
  signInAgain?: readonly string[]
  onConnect: (computer: OtherComputer, same?: boolean) => void
  onCancel: () => void
  onUseCode: () => void
  onSignedIn: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const connecting = current !== null && !current.error
  return (
    <div data-settings-section="other-computers" className="scroll-mt-8 space-y-2">
      <div className="space-y-1 border-x border-transparent px-4 text-xs text-muted-foreground">
        <h3 className="font-medium">{t('desktopAccess.others', 'Your other computers')}</h3>
        <p>
          {t(
            'desktopAccess.othersHint',
            'Computers signed in to the same APIMes account connect with one click.'
          )}
        </p>
        {signInAgain ? <SignInAgain connected={signInAgain} onSignedIn={onSignedIn} /> : null}
        {trial && !signInAgain ? (
          <p className="text-foreground">
            {t('desktopAccess.connectTrial', 'Connecting starts your Studio trial.')}
          </p>
        ) : null}
      </div>
      <div className="divide-y divide-border rounded-lg border border-border bg-card">
        {computers.map((computer) => {
          const name = computer.name || t('desktopAccess.unnamed', 'Computer with no name')
          const busy = connecting && current.id === computer.id
          const failed = current?.id === computer.id ? current.error : undefined
          return (
            <div key={computer.id} className="space-y-2 px-4 py-3">
              <div className="flex items-start gap-2">
                <Laptop aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                <div className="min-w-0 flex-1 text-sm">
                  <div className="truncate font-medium" title={name}>
                    {name}
                  </div>
                  <ServerRowStatusLabel
                    status={
                      busy
                        ? {
                            label: t('desktopAccess.connecting', 'Connecting…'),
                            tone: 'muted',
                            busy: true
                          }
                        : computer.online
                          ? { label: t('computers.online', 'Online'), tone: 'success' }
                          : { label: t('computers.offline', 'Offline'), tone: 'muted' }
                    }
                  />
                  {computer.outdated ? (
                    <p className="text-xs text-muted-foreground wrap-anywhere">
                      {t(
                        'desktopAccess.outdated',
                        'Update APIMes Studio on {{name}} first, or use a pairing code.',
                        { name }
                      )}
                    </p>
                  ) : computer.saved ? (
                    <p className="text-xs text-muted-foreground wrap-anywhere">
                      {t(
                        'desktopAccess.savedEnded',
                        'Disconnected because one of the two computers signed in again. Connect to go on with its entry above.'
                      )}
                    </p>
                  ) : null}
                </div>
                <Button
                  type="button"
                  size="xs"
                  className="-mt-0.5"
                  variant="outline"
                  disabled={
                    !busy && (connecting || !!signInAgain || computer.outdated || !computer.online)
                  }
                  onClick={() => (busy ? onCancel() : onConnect(computer))}
                >
                  {busy
                    ? t('desktopAccess.cancel', 'Cancel')
                    : t('desktopAccess.connect', 'Connect')}
                </Button>
              </div>
              {asking === computer.id && computer.replaces ? (
                <SameComputerQuestion
                  name={computer.replaces.name}
                  onAnswer={(same) => onConnect(computer, same)}
                />
              ) : null}
              {failed ? <ConnectFailure name={name} error={failed} onUseCode={onUseCode} /> : null}
            </div>
          )
        })}
      </div>
    </div>
  )
}

/** The account's computers that aren't among the servers yet; nothing where there are none. */
export function OtherComputers({
  connect
}: {
  connect: (id: string, signal: AbortSignal) => Promise<boolean>
}): React.JSX.Element | null {
  const t = useTranslate()
  const { desktop, others, setDialog } = useRuntimeServersPage()
  // The other computer can know of the trial first; its refusal is then what tells the user here.
  const [told, setTold] = useState(false)
  const [asking, setAsking] = useState<string | null>(null)
  const [answers, setAnswers] = useState<ReadonlyMap<string, boolean>>(new Map())
  const trial = desktop.trial === true || told
  const { current, start, cancel } = useConnectComputer(connect, trial, others.refresh)
  if (current?.error === 'trial_needed' && !told) {
    setTold(true)
  }
  if (!others.computers?.length) {
    return null
  }
  const onConnect = ({ id, replaces }: OtherComputer, answered?: boolean): void => {
    const answer = answered ?? answers.get(id)
    if (replaces && answer === undefined) {
      setAsking(id)
      return
    }
    setAsking(null)
    if (answer !== undefined) {
      setAnswers(new Map(answers).set(id, answer))
    }
    start(id, replaces ? answer : undefined)
  }
  return (
    <OtherComputerRows
      computers={others.computers}
      trial={trial}
      current={current}
      asking={asking}
      signInAgain={others.signInAgain ? connectedNames(desktop.devices, t) : undefined}
      onConnect={onConnect}
      onCancel={cancel}
      onUseCode={() => setDialog('add')}
      onSignedIn={others.refresh}
    />
  )
}
