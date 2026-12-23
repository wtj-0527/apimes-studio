import { useState, type JSX } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { useTranslate } from '@/i18n/use-translate'
import type { CloseChoice } from '@/app-shell/shutdown/close-choice-controller'

export function CloseChoiceDialog({ choice }: { choice: CloseChoice }): JSX.Element {
  const t = useTranslate()
  const [value, setValue] = useState('tray')
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  const title = t('tray.close.title', 'When closing the window')
  const options = [
    {
      id: 'tray',
      label: t('tray.close.minimize', 'Minimize to the system tray (recommended)'),
      detail: t(
        'tray.close.running',
        'Agents and bots keep running, and your phone can still connect'
      )
    },
    {
      id: 'quit',
      label: t('tray.close.quit', 'Quit APIMes Studio'),
      detail: t(
        'tray.close.offline',
        'Your phone will no longer be able to connect to this computer'
      )
    }
  ]
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !saving) {
          choice.cancel()
        }
      }}
    >
      <DialogContent size="confirm" scrollable>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <RadioGroup aria-label={title} value={value} onValueChange={setValue} disabled={saving}>
          {options.map((option) => (
            <label key={option.id} className="flex cursor-pointer items-start gap-3">
              <RadioGroupItem className="mt-0.5" value={option.id} />
              <span className="grid gap-1">
                <span className="text-sm font-medium">{option.label}</span>
                <span className="text-xs text-muted-foreground">{option.detail}</span>
              </span>
            </label>
          ))}
        </RadioGroup>
        <DialogDescription size="compact">
          {t(
            'tray.close.hint',
            'This choice will be remembered. You can change it in Settings › Appearance.'
          )}
        </DialogDescription>
        {failed && (
          <p role="alert" className="text-xs text-destructive">
            {t('tray.close.failed', 'Could not save your choice. Try again.')}
          </p>
        )}
        <DialogFooter>
          <Button size="sm" variant="outline" disabled={saving} onClick={choice.cancel}>
            {t('common.cancel', 'Cancel')}
          </Button>
          <Button
            size="sm"
            disabled={saving}
            onClick={() => {
              setSaving(true)
              void choice.confirm(value === 'tray').catch(() => {
                setFailed(true)
                setSaving(false)
              })
            }}
          >
            {t('tray.close.ok', 'OK')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
