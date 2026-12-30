import { AppWindow } from 'lucide-react'
import {
  ContextMenuRadioGroup,
  ContextMenuRadioItem,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger
} from '@/components/ui/context-menu'
import {
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger
} from '@/components/ui/dropdown-menu'
import { useTranslate } from '@/i18n/use-translate'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import {
  offersOpenWith,
  rememberFileOpenChoice,
  useFileOpenWith,
  type FileOpenWith
} from '@/store/plugins/file-editors/file-open-with'
import { OpenWithRows } from './OpenWithRows'

/** The file list's "Open with": remembers the pick, then opens the file as the list does. */
export function FileOpenWithContextSubmenu({
  filePath,
  readOnly,
  onOpen
}: {
  filePath: string
  readOnly: boolean
  onOpen: () => void
}): React.JSX.Element | null {
  const t = useTranslate()
  const openWith = useFileOpenWith(filePath, readOnly)
  if (isWebClientLocation() || !offersOpenWith(openWith)) {
    return null
  }
  return (
    <ContextMenuSub>
      <ContextMenuSubTrigger>
        <AppWindow />
        {t('components.fileOpenWith.title', 'Open with')}
      </ContextMenuSubTrigger>
      <ContextMenuSubContent scrollable className="max-w-[min(20rem,calc(100vw-1rem))]">
        <OpenWithRows
          openWith={openWith}
          onPick={(choice) => void rememberFileOpenChoice(openWith, choice).then(onOpen)}
          RadioGroup={ContextMenuRadioGroup}
          RadioItem={ContextMenuRadioItem}
        />
      </ContextMenuSubContent>
    </ContextMenuSub>
  )
}

/** The chat menu's "Open with", for the file card under the pointer. */
export function FileOpenWithDropdownSubmenu({
  openWith,
  onPick
}: {
  openWith: FileOpenWith
  onPick: (choice: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger>
        <AppWindow />
        {t('components.fileOpenWith.title', 'Open with')}
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent scrollable className="max-w-[min(20rem,calc(100vw-1rem))]">
        <OpenWithRows
          openWith={openWith}
          onPick={onPick}
          RadioGroup={DropdownMenuRadioGroup}
          RadioItem={DropdownMenuRadioItem}
        />
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  )
}
