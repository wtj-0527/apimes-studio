import { installWindowVisibilityInterval } from '@/lib/window-activity/window-visibility-interval'
import { useEffectEvent, useState, useRef, useEffect } from 'react'
import { desktopRequest } from './desktop-access'
import { DesktopPanel } from './desktop-panel'
import type { DesktopView, DesktopCommand } from '../../../../../shared/apimes/desktop-remote'
import { Dialog, DialogContent } from '@/components/ui/dialog'
const OFFLINE = 'peer_offline'
export function DesktopDialog({
  host,
  access,
  connect,
  close
}: {
  host: boolean
  access: DesktopView
  connect: (id: string) => Promise<boolean>
  close: () => void
}) {
  const [view, setView] = useState<DesktopView>({ enabled: true })
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  const alive = useRef(true)
  const current = useRef<string | undefined>(undefined)
  const copied = useRef('')
  const [now, setNow] = useState(Date.now)
  function forget() {
    const value = copied.current
    copied.current = ''
    if (value) {
      void navigator.clipboard
        .readText()
        .then((text) => (text === value ? navigator.clipboard.writeText('') : undefined))
        .catch(() => {})
    }
  }
  useEffect(() => {
    alive.current = true
    const tick = installWindowVisibilityInterval({
      run: () => setNow(Date.now()),
      intervalMs: 1000
    })
    return () => {
      alive.current = false
      tick()
      forget()
      if (current.current) {
        void desktopRequest({ action: 'revoke', id: current.current })
      }
    }
  }, [])
  async function run(command: DesktopCommand) {
    if (pending.current) {
      return
    }
    pending.current = true
    const poll = command.action === 'status'
    if (!poll) {
      setBusy(true)
    }
    const result = await desktopRequest(command)
    pending.current = false
    if (!alive.current) {
      const id =
        result.invite?.inviteId ?? (command.action === 'claim' ? result.claim?.id : undefined)
      if (id) {
        void desktopRequest({ action: 'revoke', id })
      }
      return
    }
    setBusy(false)
    if (!result.enabled) {
      return close()
    }
    if (result.error) {
      setView((v) => ({ ...v, error: result.error }))
      return
    }
    if (command.action === 'revoke') {
      setView((v) => ({ ...v, error: undefined }))
      return
    }
    if (result.state === 'pending' || result.invite || result.state === 'expired') {
      forget()
    }
    if (result.invite) {
      current.current = result.invite.inviteId
    } else if (!host) {
      current.current = result.state === 'pending' ? result.claim?.id : undefined
    }
    if (!host && result.environmentId) {
      setBusy(true)
      setView({ enabled: true, state: 'approved' })
      const connected = await connect(result.environmentId).catch(() => false)
      if (!alive.current) {
        return
      }
      setBusy(false)
      if (!connected) {
        setView({ ...result, state: undefined, error: OFFLINE })
        return
      }
    }
    setView((prev) => (poll && result.state === 'open' ? { ...prev, error: undefined } : result))
  }
  const pollStatus = useEffectEvent(() => {
    if (current.current) {
      void run({ action: 'status', id: current.current })
    }
  })
  useEffect(() => {
    if (
      view.state === 'approved' ||
      !current.current ||
      (!view.invite && view.state !== 'pending')
    ) {
      return
    }
    return installWindowVisibilityInterval({ run: pollStatus, intervalMs: 2000 })
  }, [view.invite, view.state])
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) {
          close()
        }
      }}
    >
      <DialogContent scrollable>
        <DesktopPanel
          key={view.claim?.id ?? view.invite?.inviteId ?? 'new'}
          access={access}
          host={host}
          view={view}
          busy={busy}
          now={now}
          run={run}
          another={() => {
            if (view.invite && view.invite.expiresAt > Date.now()) {
              setView({ enabled: true, invite: view.invite })
            } else {
              void run({ action: 'create' })
            }
          }}
          close={close}
          copied={(value) => {
            copied.current = value
          }}
        />
      </DialogContent>
    </Dialog>
  )
}
