import { Copy } from 'lucide-react'
import { toast } from 'sonner'
import { sessionAddressForClipboard } from '../../../../../../shared/agent-session/identity/orca-session-address'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'

export type CopyOrcaIdMenuItemCopy = {
  label: string
  tooltip: string
  copied: string
  failed: string
}

// Module level: React Compiler can't lower try/catch/finally inside a component.
async function copySessionAddress(
  resolveSessionId: () => Promise<string | null>,
  copy: CopyOrcaIdMenuItemCopy,
  onSettled: (() => void) | undefined
): Promise<void> {
  try {
    const address = sessionAddressForClipboard(await resolveSessionId())
    if (address) {
      await window.api.ui.writeClipboardText(address)
      toast.success(copy.copied)
    } else {
      toast.error(copy.failed)
    }
  } catch {
    toast.error(copy.failed)
  } finally {
    onSettled?.()
  }
}

/** Copies the current session address after the host resolves its ID. A missing ID fails the copy. */
export function CopyOrcaIdMenuItem({
  resolveOrcaSessionId,
  copy,
  onSettled
}: {
  resolveOrcaSessionId: () => Promise<string | null>
  copy: CopyOrcaIdMenuItemCopy
  onSettled?: () => void
}): React.JSX.Element {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <DropdownMenuItem
          onSelect={() => void copySessionAddress(resolveOrcaSessionId, copy, onSettled)}
        >
          <Copy />
          {copy.label}
        </DropdownMenuItem>
      </TooltipTrigger>
      <TooltipContent side="right" sideOffset={8} className="max-w-[220px]">
        {copy.tooltip}
      </TooltipContent>
    </Tooltip>
  )
}

/** Copies the chat's APIMes Studio session ID from the host: `apimes_session_id:<root>`, which `/clear` keeps. */
export function NativeChatCopyOrcaSessionIdMenuItem({
  resolveOrcaSessionId
}: {
  resolveOrcaSessionId: () => Promise<string | null>
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <CopyOrcaIdMenuItem
      resolveOrcaSessionId={resolveOrcaSessionId}
      copy={{
        label: t(
          'components.native-chat.contextMenu.copyOrcaSessionId',
          'Copy APIMes Studio Session ID'
        ),
        tooltip: t(
          'components.native-chat.contextMenu.orcaSessionIdTooltip',
          "APIMes Studio's ID for this chat, separate from the agent CLI's own session ID. Agents use it to refer to each other through APIMes Studio."
        ),
        copied: t(
          'components.native-chat.contextMenu.orcaSessionIdCopied',
          'APIMes Studio session ID copied'
        ),
        failed: t(
          'components.native-chat.contextMenu.orcaSessionIdCopyFailed',
          'Unable to copy APIMes Studio session ID'
        )
      }}
    />
  )
}
