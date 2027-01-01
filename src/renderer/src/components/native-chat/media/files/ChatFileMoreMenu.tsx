import {
  AppWindow,
  Download,
  Ellipsis,
  ExternalLink,
  FolderOpen,
  Globe,
  History,
  RotateCw,
  Save,
  X
} from 'lucide-react'
import { FileOpenWithDropdownSubmenu } from '@/components/file-actions/open-with/FileOpenWithSubmenus'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import type { BotFileDownloadState } from './bot-file-download-store'
import type { ChatFileCardMenu } from './chat-file-card-menu'

/** `media-tool` over a picture. */
type ToolVariant = 'ghost-muted' | 'media-tool'

/** A card's one side button: everything else to do with the file, or what a running or failed save needs. */
export function ChatFileCardTool({
  variant = 'ghost-muted',
  state,
  name,
  menu,
  onRetry,
  onCancel
}: {
  variant?: ToolVariant
  state: BotFileDownloadState
  name: string
  menu: ChatFileCardMenu
  onRetry: () => void
  onCancel: () => void
}): React.JSX.Element {
  const t = useTranslate()
  if (state.status !== 'running' && state.status !== 'failed') {
    return <ChatFileMoreMenu variant={variant} name={name} menu={menu} />
  }
  const [Icon, label, onClick] =
    state.status === 'running'
      ? [X, t('components.native-chat.botFile.cancel', 'Cancel download'), onCancel]
      : [RotateCw, t('components.native-chat.botFile.retry', 'Retry download'), onRetry]
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant={variant}
          size="icon-toolbar"
          className="shrink-0"
          aria-label={`${label}: ${name}`}
          onClick={onClick}
        >
          <Icon className="size-4" />
        </Button>
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={4}>
        {label}
      </TooltipContent>
    </Tooltip>
  )
}

function ChatFileMoreMenu({
  variant,
  name,
  menu
}: {
  variant: ToolVariant
  name: string
  menu: ChatFileCardMenu
}): React.JSX.Element {
  const t = useTranslate()
  const more = t('components.native-chat.botFile.more', 'More')
  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <Button
              variant={variant}
              size="icon-toolbar"
              className="shrink-0"
              aria-label={`${more}: ${name}`}
            >
              <Ellipsis className="size-4" />
            </Button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent side="top" sideOffset={4}>
          {more}
        </TooltipContent>
      </Tooltip>
      <DropdownMenuContent align="end" className="w-56">
        <ChatFileMenuItems menu={menu} />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** The same rows from "⋯" and a right-click; a row that can't work isn't there. */
export function ChatFileMenuItems({ menu }: { menu: ChatFileCardMenu }): React.JSX.Element {
  const t = useTranslate()
  const openWith = menu.openWith()
  const browsers = menu.browsers?.() ?? []
  return (
    <>
      {menu.openSaved ? (
        <DropdownMenuItem onSelect={menu.openSaved}>
          <AppWindow />
          {t('components.native-chat.botFile.openWithDefaultApp', 'Open with default app')}
        </DropdownMenuItem>
      ) : (
        <DropdownMenuItem onSelect={menu.download}>
          <Download />
          {t('components.native-chat.botFile.download', 'Download')}
        </DropdownMenuItem>
      )}
      {menu.saveAs ? (
        <DropdownMenuItem onSelect={menu.saveAs}>
          <Save />
          {t('components.native-chat.botFile.saveAs', 'Save as…')}
        </DropdownMenuItem>
      ) : null}
      {menu.showFolder ? (
        <DropdownMenuItem onSelect={menu.showFolder}>
          <FolderOpen />
          {t('components.native-chat.botFile.openFolder', 'Open folder')}
        </DropdownMenuItem>
      ) : null}
      {browsers.map(({ id, label, onSelect }) => (
        <DropdownMenuItem key={id} onSelect={onSelect}>
          {id === 'system-browser' ? <ExternalLink /> : <Globe />}
          {label}
        </DropdownMenuItem>
      ))}
      {openWith || menu.versions ? <DropdownMenuSeparator /> : null}
      {openWith ? (
        <FileOpenWithDropdownSubmenu openWith={openWith.openWith} onPick={openWith.pick} />
      ) : null}
      {menu.versions ? (
        <DropdownMenuItem onSelect={menu.versions}>
          <History />
          {t('components.native-chat.botFile.versions', 'Version history')}
        </DropdownMenuItem>
      ) : null}
    </>
  )
}
