import { useTranslate } from '@/i18n/use-translate'
import { BotChatPaging } from '../chat-tree/BotChatRowControls'

/** "Show N more" under the teammates' chats, starting under their titles. */
export function BotSidebarTeammatePaging({
  more,
  steps,
  onStep
}: {
  /** How many the next step adds. */
  more: number
  steps: number
  onStep: (steps: number) => void
}): React.JSX.Element {
  const t = useTranslate()
  const label = t('bots.chats.showMoreCount', 'Show {{count}} more', { count: more })
  return (
    <BotChatPaging
      more={more > 0 ? [{ label, onClick: () => onStep(steps + 1) }] : []}
      onFewer={steps > 0 ? () => onStep(0) : null}
      className="pr-2 pb-1 pl-5.5"
    />
  )
}
