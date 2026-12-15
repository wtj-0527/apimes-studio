import { useEffect, useState } from 'react'
import { Loader2, Lock } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '../../ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '../../ui/dialog'
import { Input } from '../../ui/input'
import { Label } from '../../ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../ui/select'
import { useTranslate } from '@/i18n/use-translate'
import { readIpcErrorMessage } from '@/runtime/errors/ipc-error'
import {
  DEFAULT_DOUBAO_SPEECH_RESOURCE_ID,
  isDoubaoSpeechResourceId,
  type DoubaoSpeechResourceId
} from '../../../../../shared/speech/doubao-speech-resource'

type DoubaoProviderDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  onSaved: () => void
}

export function DoubaoProviderDialog({
  open,
  onOpenChange,
  onSaved
}: DoubaoProviderDialogProps): React.JSX.Element {
  const t = useTranslate()
  const [apiKey, setApiKey] = useState('')
  const [resourceId, setResourceId] = useState<DoubaoSpeechResourceId>(
    DEFAULT_DOUBAO_SPEECH_RESOURCE_ID
  )
  const [hasSavedKey, setHasSavedKey] = useState(false)
  const [pending, setPending] = useState(false)

  useEffect(() => {
    if (!open) {
      return
    }
    let cancelled = false
    setApiKey('')
    void window.api.speech
      .getDoubaoProvider()
      .then((summary) => {
        if (cancelled) {
          return
        }
        setHasSavedKey(summary !== null)
        setResourceId(summary?.resourceId ?? DEFAULT_DOUBAO_SPEECH_RESOURCE_ID)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [open])

  const canSave = !pending && (apiKey.trim() !== '' || hasSavedKey)

  const save = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault()
    if (!canSave) {
      return
    }
    setPending(true)
    try {
      await window.api.speech.saveDoubaoProvider({ apiKey, resourceId })
      onSaved()
      onOpenChange(false)
    } catch (err) {
      toast.error(
        readIpcErrorMessage(err) ??
          t('components.settings.voice.doubao.updateFailed', 'Could not save the Doubao key')
      )
    }
    setPending(false)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('components.settings.voice.doubao.title', 'Doubao speech')}</DialogTitle>
          <DialogDescription>
            {t(
              'components.settings.voice.doubao.description',
              'Audio streams to Volcengine only while the Doubao model is selected, and words appear as you speak. Create an API key in the Volcengine speech console.'
            )}
          </DialogDescription>
        </DialogHeader>
        <form className="space-y-3" onSubmit={(event) => void save(event)}>
          <div className="space-y-2">
            <Label htmlFor="doubao-api-key">
              {t('components.settings.voice.doubao.apiKey', 'API Key')}
            </Label>
            <Input
              id="doubao-api-key"
              type="password"
              value={apiKey}
              placeholder={
                hasSavedKey
                  ? t('components.settings.voice.doubao.keySaved', 'Saved key kept')
                  : undefined
              }
              autoComplete="off"
              spellCheck={false}
              disabled={pending}
              onChange={(event) => setApiKey(event.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label id="doubao-resource-id-label">
              {t('components.settings.voice.doubao.resourceId', 'Billing plan (advanced)')}
            </Label>
            <Select
              value={resourceId}
              disabled={pending}
              onValueChange={(value) => {
                if (isDoubaoSpeechResourceId(value)) {
                  setResourceId(value)
                }
              }}
            >
              <SelectTrigger
                size="sm"
                className="w-full"
                aria-labelledby="doubao-resource-id-label"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="volc.seedasr.sauc.duration">
                  {t('components.settings.voice.doubao.resourceDuration', 'Pay by the hour')}
                </SelectItem>
                <SelectItem value="volc.seedasr.sauc.concurrent">
                  {t('components.settings.voice.doubao.resourceConcurrent', 'Concurrent streams')}
                </SelectItem>
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">
              {t(
                'components.settings.voice.doubao.resourceHint',
                'Match the Doubao streaming ASR 2.0 plan enabled for your key.'
              )}
            </p>
          </div>
          <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground/70">
            <Lock className="size-3 shrink-0" />
            {t(
              'auto.components.settings.OpenAiTranscriptionKeyDialog.d246b2bdb3',
              'Local runtime keys are stored in ~/.orca using Electron encrypted storage when available.'
            )}
          </p>
          <DialogFooter>
            <Button type="submit" disabled={!canSave}>
              {pending ? <Loader2 className="size-4 animate-spin" /> : null}
              {t('components.settings.voice.doubao.save', 'Save')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
