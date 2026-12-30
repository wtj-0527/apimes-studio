import { AppWindow, Eye, Puzzle } from 'lucide-react'
import {
  OPEN_WITH_BUILT_IN,
  OPEN_WITH_DEFAULT_APP
} from '#shared/plugins/contributions/plugin-file-open-choice'
import { PluginContributionIcon } from '@/components/plugins/PluginContributionIcon'
import type { ContextMenuRadioGroup, ContextMenuRadioItem } from '@/components/ui/context-menu'
import type { DropdownMenuRadioGroup, DropdownMenuRadioItem } from '@/components/ui/dropdown-menu'
import { useTranslate } from '@/i18n/use-translate'
import type { FileOpenWith } from '@/store/plugins/file-editors/file-open-with'

type OpenWithMenuParts = {
  RadioGroup: typeof ContextMenuRadioGroup | typeof DropdownMenuRadioGroup
  RadioItem: typeof ContextMenuRadioItem | typeof DropdownMenuRadioItem
}

/** The rows of every "Open with" menu: plugins, the built-in preview, then the default app. */
export function OpenWithRows({
  openWith: { editors, builtIn, choice },
  onPick,
  RadioGroup,
  RadioItem
}: OpenWithMenuParts & {
  openWith: FileOpenWith
  onPick: (choice: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const row = (value: string, icon: React.ReactNode, label: string): React.JSX.Element => (
    <RadioItem key={value} value={value} indicator="check" onSelect={() => onPick(value)}>
      {icon}
      <span className="min-w-0 truncate" title={label}>
        {label}
      </span>
    </RadioItem>
  )
  return (
    <RadioGroup value={choice ?? ''}>
      {editors.map((editor) => {
        const sharesPlugin = editors.some(
          (other) => other.pluginKey === editor.pluginKey && other.key !== editor.key
        )
        return row(
          editor.key,
          <PluginContributionIcon
            url={editor.iconUrl}
            fallback={Puzzle}
            className="size-4 shrink-0"
          />,
          sharesPlugin ? `${editor.pluginName} · ${editor.title}` : editor.pluginName
        )
      })}
      {builtIn &&
        row(
          OPEN_WITH_BUILT_IN,
          <Eye className="size-4" />,
          t('components.fileOpenWith.builtIn', 'Built-in preview')
        )}
      {row(
        OPEN_WITH_DEFAULT_APP,
        <AppWindow className="size-4" />,
        t('components.native-chat.botFile.openWithDefaultApp', 'Open with default app')
      )}
    </RadioGroup>
  )
}
