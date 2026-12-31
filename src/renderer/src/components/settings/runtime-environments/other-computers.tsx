import { useState } from 'react'
import { Laptop, Loader2 } from 'lucide-react'
import type { OtherComputer } from '#shared/apimes/desktop-remote'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { ServerListRow } from '../host-rows/ServerListRow'
import { useDesktopFailure } from './desktop-failure'
import { RenewStudio } from './desktop-renew'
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
  return (
    <div role="alert" className="space-y-1 text-xs">
      <p className="text-destructive wrap-anywhere">{failure}</p>
      {error === 'trial_needed' ? null : (
        <Button type="button" variant="link-muted" size="inlineText" onClick={onUseCode}>
          {t('desktopAccess.useCode', 'Use a pairing code')}
        </Button>
      )}
    </div>
  )
}

/** The rows alone, as a fixture shows them. */
export function OtherComputerRows({
  computers,
  trial,
  current,
  onConnect,
  onCancel,
  onUseCode
}: {
  computers: readonly OtherComputer[]
  trial: boolean
  current: ConnectingComputer | null
  onConnect: (id: string) => void
  onCancel: () => void
  onUseCode: () => void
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
        {trial ? (
          <p className="text-foreground">
            {t('desktopAccess.connectTrial', 'Connecting starts your Studio trial.')}
          </p>
        ) : null}
      </div>
      <div className="divide-y divide-border rounded-lg border border-border bg-card">
        {computers.map((computer) => {
          const name = computer.name || t('desktopAccess.unnamed', 'Computer with no name')
          const busy = connecting && current.id === computer.id
          const note = computer.outdated
            ? t(
                'desktopAccess.outdated',
                'Update APIMes Studio on {{name}} first, or use a pairing code.',
                { name }
              )
            : computer.replaces
              ? t('desktopAccess.replaces', 'Takes the place of its old offline entry above.')
              : null
          return (
            <ServerListRow
              key={computer.id}
              layout="inline-status"
              icon={<Laptop className="size-4" />}
              name={name}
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
              meta={note && !busy ? <span className="wrap-anywhere">{note}</span> : null}
              primaryAction={
                busy ? (
                  <Button type="button" size="xs" variant="outline" onClick={onCancel}>
                    <Loader2 className="animate-spin" />
                    {t('desktopAccess.cancel', 'Cancel')}
                  </Button>
                ) : (
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    disabled={connecting || computer.outdated || !computer.online}
                    onClick={() => onConnect(computer.id)}
                  >
                    {t('desktopAccess.connect', 'Connect')}
                  </Button>
                )
              }
              footer={
                current?.error && current.id === computer.id ? (
                  <ConnectFailure name={name} error={current.error} onUseCode={onUseCode} />
                ) : null
              }
            />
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
  const { desktop, others, setDialog } = useRuntimeServersPage()
  // The other computer can know of the trial first; its refusal is then what tells the user here.
  const [told, setTold] = useState(false)
  const trial = desktop.trial === true || told
  const { current, start, cancel } = useConnectComputer(connect, trial, others.refresh)
  if (current?.error === 'trial_needed' && !told) {
    setTold(true)
  }
  if (!others.computers?.length) {
    return null
  }
  return (
    <OtherComputerRows
      computers={others.computers}
      trial={trial}
      current={current}
      onConnect={start}
      onCancel={cancel}
      onUseCode={() => setDialog('add')}
    />
  )
}
