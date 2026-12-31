import { History, Save } from 'lucide-react'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { useTranslate } from '@/i18n/use-translate'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import { saveTabAs } from './chat-file-resolutions'

/** The header menu's items for a chat's file, which is found in its chat and not in a folder. */
export function ChatFileMenuItems({
  file,
  onShowVersions
}: {
  file: OpenFile
  onShowVersions: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <>
      <DropdownMenuItem onSelect={() => void saveTabAs(file)}>
        <Save />
        {t('components.native-chat.botFile.saveAs', 'Save as…')}
      </DropdownMenuItem>
      <DropdownMenuItem onSelect={onShowVersions}>
        <History />
        {t('components.native-chat.botFile.versions', 'Version history')}
      </DropdownMenuItem>
    </>
  )
}
