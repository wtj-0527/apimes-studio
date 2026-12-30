import { Users } from 'lucide-react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/class-names'
import { useTeammateChatName } from '@/lib/bot-own-work'
import { useBotForChatTab } from '@/lib/bots/workspaces/bot-workspace'
import { useTranslate } from '@/i18n/use-translate'
import {
  useSharedBotHostOf,
  useTeamSharingOffered
} from '@/runtime/hosts/shared-bot-hosts/shared-bot-host-catalog'
import type { ExecutionHostId } from '#shared/execution-host/execution-host'
import type { Bot } from '../../../../../shared/bot-types'
import { botAccountDisplayName } from '../../../../../shared/bots/chats/bot-home-of'
import { shownOwnerName, shownTeammateName } from '#shared/bots/sharing/shared-person-name'

/** "Shared by <owner>" on an agent shared with this account, "Shared with <people>" on one it shares. */
export function useBotShareLine(bot: Bot): string | null {
  const t = useTranslate()
  const sharedHost = useSharedBotHostOf(bot.hostId)
  const offered = useTeamSharingOffered()
  if (sharedHost) {
    return t('bots.share.sharedBy', 'Shared by {{name}}', {
      name: shownOwnerName(sharedHost.ownerName, t)
    })
  }
  // The owner's list stays kept, but shows only where the cloud takes shares, as Share… does.
  const people = (offered ? (bot.shares ?? []) : []).map((share) =>
    shownTeammateName(share.kind === 'account' ? botAccountDisplayName(share) : null, t)
  )
  return people.length > 0
    ? t('bots.share.sharedWith', 'Shared with {{names}}', { names: people.join(', ') })
    : null
}

/** The people mark after a shared agent's name, both ways; its tooltip says who. */
export function BotShareMark({ line }: { line: string }): React.JSX.Element {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span role="img" aria-label={line} className="flex shrink-0 text-muted-foreground">
          <Users className="size-3" aria-hidden />
        </span>
      </TooltipTrigger>
      <TooltipContent side="top" className="max-w-72 break-words">
        {line}
      </TooltipContent>
    </Tooltip>
  )
}

/** The people mark and whose shared chat it is, in text; a long name shortens. */
export function SharedChatMark({
  label,
  icon = true,
  className
}: {
  /** Left out where the title beside it already names them. */
  label?: string
  /** Off where the row's own icon already is the people mark. */
  icon?: boolean
  className?: string
}): React.JSX.Element {
  return (
    <span
      className={cn(
        'inline-flex min-w-0 items-center gap-1 font-normal text-muted-foreground',
        className
      )}
    >
      {icon ? <Users className="size-3 shrink-0" aria-hidden /> : null}
      {label ? <span className="min-w-0 truncate">{label}</span> : null}
    </span>
  )
}

/** The mark of an open chat tab in a search result, when the chat is a teammate's. */
export function TeammateTabMark({
  worktreeId,
  hostId,
  sessionId,
  className
}: {
  worktreeId: string
  hostId: ExecutionHostId | undefined
  sessionId: string
  className?: string
}): React.JSX.Element | null {
  const t = useTranslate()
  const name = useTeammateChatName(useBotForChatTab(worktreeId, hostId), sessionId)
  return name === null ? null : (
    <SharedChatMark
      label={t('bots.chats.personChat', '{{name}}’s chat', { name })}
      className={className}
    />
  )
}

/** The hover card's line naming who shared it, or with whom. */
export function BotHoverShareLine({ line }: { line: string }): React.JSX.Element {
  return (
    <div className="mt-2.5 flex min-w-0 items-center gap-1.5 border-t border-border pt-2 text-xs leading-4 text-foreground">
      <Users className="size-3 shrink-0 text-muted-foreground" aria-hidden />
      <span className="min-w-0 truncate">{line}</span>
    </div>
  )
}
