import { useState } from 'react'
import { Check, Copy, Eye, EyeOff } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import type { DesktopInvite } from '../../../../../shared/apimes/desktop-remote'
export function DesktopInviteCard({
  invite,
  countdown,
  copied,
  setFailed
}: {
  invite: DesktopInvite
  countdown: string
  copied: (value: string) => void
  setFailed: (failed: boolean) => void
}) {
  const t = useTranslate()
  const [visible, setVisible] = useState(false)
  const [copy, setCopy] = useState(false)
  return (
    <div className="space-y-2 rounded-lg border border-border bg-muted/30 p-3">
      <div className="flex items-center justify-between gap-2">
        <span>{t('desktopAccess.code', 'One-time invitation code')}</span>
        <span className="font-mono text-xs tabular-nums">{countdown}</span>
      </div>
      <div className="flex gap-1">
        <Input
          readOnly
          tabIndex={-1}
          aria-label={t('desktopAccess.code', 'One-time invitation code')}
          className="font-mono"
          value={visible ? invite.code : '••••••••••••'}
        />
        <Button
          variant="ghost"
          size="icon"
          aria-label={
            visible ? t('desktopAccess.hide', 'Hide code') : t('desktopAccess.show', 'Show code')
          }
          onClick={() => setVisible(!visible)}
        >
          {visible ? <EyeOff /> : <Eye />}
        </Button>
        <Button
          variant="outline"
          onClick={() =>
            void navigator.clipboard
              .writeText(invite.code)
              .then(() => {
                setCopy(true)
                copied(invite.code)
                setFailed(false)
              })
              .catch(() => setFailed(true))
          }
        >
          {copy ? <Check /> : <Copy />}
          {copy ? t('desktopAccess.copied', 'Copied') : t('desktopAccess.copy', 'Copy')}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        {t(
          'desktopAccess.once',
          'The code expires when claimed. Clipboard history may keep a copy.'
        )}
      </p>
    </div>
  )
}
