import { AppWindow, Eye, FileText, Puzzle } from 'lucide-react'
import {
  OPEN_WITH_BUILT_IN,
  OPEN_WITH_DEFAULT_APP
} from '#shared/plugins/contributions/plugin-file-open-choice'
import { PluginContributionIcon } from '@/components/plugins/PluginContributionIcon'
import type { ContextMenuItem } from '@/components/ui/context-menu'
import type { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { useTranslate } from '@/i18n/use-translate'
import type { FileOpenWith } from '@/store/plugins/file-editors/file-open-with'

/** The rows of every "Open with" menu: plugins, the built-in view, then the default app. */
export function OpenWithRows({
  openWith: { editors, builtIn, builtInEdits },
  onPick,
  Item
}: {
  openWith: FileOpenWith
  onPick: (choice: string) => void
  Item: typeof ContextMenuItem | typeof DropdownMenuItem
}): React.JSX.Element {
  const t = useTranslate()
  const row = (value: string, icon: React.ReactNode, label: string): React.JSX.Element => (
    <Item key={value} onSelect={() => onPick(value)}>
      {icon}
      <span className="min-w-0 truncate" title={label}>
        {label}
      </span>
    </Item>
  )
  return (
    <>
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
          builtInEdits ? <FileText className="size-4" /> : <Eye className="size-4" />,
          builtInEdits
            ? t('components.fileOpenWith.builtInEditor', 'Built-in editor')
            : t('components.fileOpenWith.builtIn', 'Built-in preview')
        )}
      {row(
        OPEN_WITH_DEFAULT_APP,
        <AppWindow className="size-4" />,
        t('components.native-chat.botFile.openWithDefaultApp', 'Open with default app')
      )}
    </>
  )
}
