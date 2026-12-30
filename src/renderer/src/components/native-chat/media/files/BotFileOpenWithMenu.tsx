import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem
} from '@/components/ui/dropdown-menu'
import { DropdownMenuPointAnchor } from '@/components/ui/dropdown-menu-point-anchor'
import { OpenWithRows } from '@/components/file-actions/open-with/OpenWithRows'
import { useTranslate } from '@/i18n/use-translate'
import type { BotFileOpenAsk } from './use-bot-file-open'

/** Asks, at the button that was pressed, which plugin or app opens this format from now on. */
export function BotFileOpenWithMenu({
  ask: { openWith, button },
  onPick,
  onClose
}: {
  ask: BotFileOpenAsk
  onPick: (choice: string) => void
  onClose: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const { left, bottom } = button.getBoundingClientRect()
  return (
    <DropdownMenu open onOpenChange={(open) => !open && onClose()}>
      <DropdownMenuPointAnchor x={left} y={bottom} />
      <DropdownMenuContent
        align="start"
        collisionPadding={8}
        className="max-w-[min(20rem,calc(100vw-1rem))]"
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          button.focus({ preventScroll: true })
        }}
      >
        <DropdownMenuLabel>{t('components.fileOpenWith.title', 'Open with')}</DropdownMenuLabel>
        <OpenWithRows
          openWith={openWith}
          onPick={onPick}
          RadioGroup={DropdownMenuRadioGroup}
          RadioItem={DropdownMenuRadioItem}
        />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
