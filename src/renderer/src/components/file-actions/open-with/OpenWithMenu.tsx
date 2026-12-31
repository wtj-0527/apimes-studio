import { useState } from 'react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel
} from '@/components/ui/dropdown-menu'
import { DropdownMenuPointAnchor } from '@/components/ui/dropdown-menu-point-anchor'
import { useTranslate } from '@/i18n/use-translate'
import type { FileOpenWith } from '@/store/plugins/file-editors/file-open-with'
import type { OpenWithAnchor } from '@/store/plugins/file-editors/open-with-ask'
import { OpenWithRows } from './OpenWithRows'

const DOUBLE_CLICK_MS = 500

/** Asks, at the row or button that was pressed, what opens the file this time. */
export function OpenWithMenu({
  openWith,
  anchor,
  onPick,
  onClose,
  onDoubleClick,
  restoreFocus
}: {
  openWith: FileOpenWith
  anchor: OpenWithAnchor
  onPick: (choice: string) => void
  onClose: () => void
  /** The press that opened this was the first of a double click. */
  onDoubleClick?: () => void
  restoreFocus?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [opened] = useState(() => {
    return { rect: anchor.getBoundingClientRect(), at: performance.now() }
  })
  return (
    <DropdownMenu open onOpenChange={(open) => !open && onClose()}>
      <DropdownMenuPointAnchor x={opened.rect.left} y={opened.rect.bottom} />
      <DropdownMenuContent
        align="start"
        collisionPadding={8}
        className="max-w-[min(20rem,calc(100vw-1rem))]"
        onPointerDownOutside={(event) => {
          // Why: a double click's second press would close the menu its first one opened.
          const { clientX: x, clientY: y } = event.detail.originalEvent
          const { left, right, top, bottom } = opened.rect
          const onAnchor = x >= left && x <= right && y >= top && y <= bottom
          if (onAnchor && performance.now() - opened.at < DOUBLE_CLICK_MS) {
            event.preventDefault()
            onDoubleClick?.()
          }
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          if (restoreFocus) {
            restoreFocus()
          } else {
            anchor.focus({ preventScroll: true })
          }
        }}
      >
        <DropdownMenuLabel>{t('components.fileOpenWith.title', 'Open with')}</DropdownMenuLabel>
        <OpenWithRows openWith={openWith} onPick={onPick} Item={DropdownMenuItem} />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
