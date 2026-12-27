import React, { useId, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { BotFoldChevron } from './sidebar/BotFoldChevron'

/** "Advanced", folded until opened: where Webhooks sit so they don't take the main list's place. */
export function BotConnectorsAdvanced({
  bare = false,
  className,
  children
}: {
  /** A connector's page is showing: no fold, its rows as they are (they hide unless theirs). */
  bare?: boolean
  className?: string
  children: React.ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  const panelId = useId()
  return (
    <div className={cn('flex flex-col', !bare && className)}>
      <button
        hidden={bare}
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((value) => !value)}
        className="flex w-fit items-center gap-1 rounded-md py-1 pr-1.5 pl-2 text-xs font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
      >
        <BotFoldChevron open={open} className="size-3.5" />
        {t('bots.connectors.advanced', 'Advanced')}
      </button>
      {/* One tree either way, so a row's page and dialogs keep their state. */}
      <div id={panelId} hidden={!open && !bare}>
        {children}
      </div>
    </div>
  )
}
