import { Trash2 } from 'lucide-react'
import { Button } from '../../../ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '../../../ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'

/** One phone in Settings > Mobile, paired by code or signed in. */
export function PhoneDeviceRow({
  name,
  children,
  onRemove
}: {
  name: string
  children: React.ReactNode
  onRemove: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="flex items-center justify-between gap-3 rounded-lg border border-border/60 px-3 py-2">
      <div className="min-w-0">
        <div className="truncate text-sm font-medium" title={name}>
          {name}
        </div>
        {children}
      </div>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="ghost-destructive"
            size="sm"
            className="shrink-0"
            onClick={onRemove}
            aria-label={t('auto.components.mobile.MobileHero.34f878d04f', 'Remove {{value0}}', {
              value0: name
            })}
          >
            <Trash2 className="size-3.5" />
          </Button>
        </TooltipTrigger>
        <TooltipContent>{t('auto.components.mobile.phoneRemoval.remove', 'Remove')}</TooltipContent>
      </Tooltip>
    </div>
  )
}
