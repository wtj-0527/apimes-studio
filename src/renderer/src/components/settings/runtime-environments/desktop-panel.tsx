import { CircleCheck, LoaderCircle } from 'lucide-react'
import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'
import { APIMES_STUDIO_PLAN_URL } from '../../../../../shared/apimes/apimes/apimes-agent-routing'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { useState } from 'react'
import { DesktopInviteCard } from './desktop-invite'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog'
import { DesktopRouteLabel } from './desktop-route-tag'
import type { DesktopView, DesktopCommand } from '../../../../../shared/apimes/desktop-remote'
import { useDesktopFailure } from './desktop-failure'

export function DesktopPanel({
  host,
  access,
  view,
  busy,
  now,
  run,
  close,
  another,
  copied
}: {
  host: boolean
  access: DesktopView
  view: DesktopView
  busy: boolean
  now: number
  run: (cmd: DesktopCommand) => Promise<void>
  close: () => void
  another: () => void
  copied: (value: string) => void
}) {
  const t = useTranslate()
  const locale = useIntlLocale()
  const [input, setInput] = useState('')
  const [failed, setFailed] = useState(false)
  const [remove, setRemove] = useState('')
  const { claim, state, invite } = view
  const expiry = invite?.expiresAt ?? claim?.expiresAt ?? now
  const remaining = Math.max(0, Math.ceil((expiry - now) / 1000))
  const countdown = `${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, '0')}`
  const pending = state === 'pending' && claim && remaining > 0 ? claim : undefined
  const success = state === 'approved' && claim
  const account = useAppStoreKey(
    'orcaProfileAuthStatus',
    (s) => s?.cloud?.email || s?.cloud?.displayName
  )
  const renew = (view.error ?? access.error) === 'studio_plan_required'
  const route = success ? access.devices?.find((d) => d.id === success.id)?.route : undefined
  const expired = !success && !!(invite || state === 'pending') && !remaining
  const error = useDesktopFailure(view.error ?? access.error ?? (expired ? 'expired' : state))
  const device = access.devices?.find((d) => d.id === remove)
  const cancel = t('desktopAccess.cancel', 'Cancel')
  const revoke = t('desktopAccess.revoke', 'Revoke access')
  if (device) {
    return (
      <>
        <DialogHeader>
          <DialogTitle>{revoke}</DialogTitle>
          <DialogDescription className="wrap-anywhere">
            {t('desktopAccess.confirm', 'All connections to {{name}} will close immediately.', {
              name: device.name
            })}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={() => setRemove('')}>
            {cancel}
          </Button>
          <Button
            variant="destructive"
            disabled={busy}
            onClick={() => void run({ action: 'revoke', id: device.id }).then(() => setRemove(''))}
          >
            {t('desktopAccess.end', 'Revoke and disconnect')}
          </Button>
        </DialogFooter>
      </>
    )
  }
  return (
    <>
      <DialogHeader>
        <DialogTitle>
          {host
            ? pending
              ? t('desktopAccess.approve', 'Allow this computer to connect?')
              : t('desktopAccess.via', 'Share via APIMes')
            : t('desktopAccess.join', 'Connect another computer')}
        </DialogTitle>
        <DialogDescription className={pending || success || busy || invite ? 'sr-only' : undefined}>
          {t(
            'desktopAccess.warning',
            'Use the same APIMes account on both computers. The other computer can run commands and edit files on the host. When connected directly, the other computer can see this computer’s network address.'
          )}
        </DialogDescription>
      </DialogHeader>
      <div className="space-y-3 text-sm">
        <div className="flex flex-wrap justify-between gap-1 text-xs text-muted-foreground">
          <span className="wrap-anywhere">
            {t('desktopAccess.account', 'Account {{id}}', { id: account || access.account })}
          </span>
          {access.planExpiresAt ? (
            <span>
              {t('desktopAccess.plan', 'Studio expires {{date}}', {
                date: new Date(access.planExpiresAt).toLocaleDateString(locale)
              })}
            </span>
          ) : null}
        </div>
        {host && access.trial && !invite && !claim ? (
          <p>{t('desktopAccess.trial', 'Generating a code starts your Studio trial.')}</p>
        ) : null}
        {success ? (
          <p role="status" className="flex items-center gap-2 wrap-anywhere font-medium">
            <CircleCheck className="size-5 shrink-0" />
            {t('desktopAccess.success', 'Connected to {{name}}', { name: success.name })}
          </p>
        ) : null}
        {route ? <DesktopRouteLabel route={route} /> : null}
        {invite && !success && !expired ? (
          <DesktopInviteCard
            key={invite.inviteId}
            invite={invite}
            countdown={countdown}
            copied={copied}
            setFailed={setFailed}
          />
        ) : null}
        {pending && !expired ? (
          <div className="space-y-2 rounded-lg border border-border bg-muted/30 p-3">
            <div className="wrap-anywhere font-medium">{pending.name}</div>
            <div className="flex flex-wrap justify-between gap-1 text-xs text-muted-foreground">
              <span>
                {t('desktopAccess.key', 'Fingerprint {{key}}', { key: pending.fingerprint })}
              </span>
              <span>{countdown}</span>
            </div>
            <div className="text-center font-mono text-2xl tracking-widest">
              {pending.checkCode}
            </div>
            <p className="text-xs">
              {host
                ? t('desktopAccess.match', 'Allow access only if both screens show this number.')
                : t(
                    'desktopAccess.wait',
                    'Check this number on the host and allow the connection there.'
                  )}
            </p>
          </div>
        ) : null}
        {!host && !pending && !success && !view.environmentId && !busy ? (
          <div className="space-y-2">
            <label className="block" htmlFor="desktop-code">
              {t('desktopAccess.code', 'One-time invitation code')}
            </label>
            <div className="flex gap-2">
              <Input
                id="desktop-code"
                autoComplete="off"
                spellCheck={false}
                type="password"
                value={input}
                onChange={(e) => setInput(e.target.value.trim())}
              />
              <Button
                variant="outline"
                onClick={() =>
                  void navigator.clipboard
                    .readText()
                    .then((text) => {
                      setInput(text.trim())
                      setFailed(false)
                    })
                    .catch(() => setFailed(true))
                }
              >
                {t('desktopAccess.paste', 'Paste')}
              </Button>
            </div>
          </div>
        ) : null}
        {host && !pending && !success
          ? access.devices
              ?.filter((d) => !d.environmentId)
              .map((d) => (
                <div
                  key={d.id}
                  className="flex items-center justify-between gap-2 border-t border-border pt-2"
                >
                  <div className="min-w-0">
                    <div className="truncate" title={d.name}>
                      {d.name}
                    </div>
                    {d.route ? (
                      <div className="text-xs text-muted-foreground">
                        <DesktopRouteLabel route={d.route} />
                      </div>
                    ) : null}
                  </div>
                  <Button variant="outline" size="xs" onClick={() => setRemove(d.id)}>
                    {revoke}
                  </Button>
                </div>
              ))
          : null}
        {busy ? (
          <p role="status" className="flex items-center gap-2 text-xs text-muted-foreground">
            <LoaderCircle className="size-4 animate-spin" />
            {t('desktopAccess.connecting', 'Connecting…')}
          </p>
        ) : null}
        {error || failed ? (
          <p role="alert" className="text-sm text-destructive">
            {error || t('desktopAccess.clip', 'Clipboard unavailable. Copy or paste manually.')}
          </p>
        ) : null}
      </div>
      <DialogFooter>
        {renew ? (
          <Button onClick={() => openAppHttpLink(APIMES_STUDIO_PLAN_URL)}>
            {t('desktopAccess.renew', 'Renew Studio')}
          </Button>
        ) : success ? (
          <>
            {host ? (
              <Button variant="outline" onClick={another}>
                {t('desktopAccess.another', 'Connect another computer')}
              </Button>
            ) : null}
            <Button onClick={close}>{t('desktopAccess.done', 'Done')}</Button>
          </>
        ) : host && pending && !expired ? (
          <>
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => void run({ action: 'decide', id: pending.id, approve: false })}
            >
              {t('desktopAccess.deny', 'Deny')}
            </Button>
            <Button
              disabled={busy}
              onClick={() => void run({ action: 'decide', id: pending.id, approve: true })}
            >
              {t('desktopAccess.allow', 'Allow this device')}
            </Button>
          </>
        ) : (
          <>
            <Button variant="outline" onClick={close}>
              {host && invite
                ? t('desktopAccess.stop', 'Stop sharing')
                : pending || busy
                  ? cancel
                  : t('desktopAccess.close', 'Close')}
            </Button>
            {host ? (
              <Button
                variant={invite && !expired ? 'outline' : 'default'}
                disabled={busy || !!access.error}
                onClick={() => {
                  void run({ action: 'create' })
                }}
              >
                {invite || claim
                  ? t('desktopAccess.refresh', 'Generate new code')
                  : t('desktopAccess.create', 'Generate one-time code')}
              </Button>
            ) : !success && !pending && !view.environmentId && !busy ? (
              <Button
                disabled={busy || !input || !!access.error}
                onClick={() => {
                  void run({ action: 'claim', code: input })
                  setInput('')
                }}
              >
                {t('desktopAccess.request', 'Request connection')}
              </Button>
            ) : null}
          </>
        )}
      </DialogFooter>
    </>
  )
}
