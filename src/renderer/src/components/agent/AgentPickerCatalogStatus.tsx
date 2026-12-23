import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { retryAgentPickerCatalog } from './agent-launch-picker-acquisition'
import type { AgentPickerEntry } from '../../../../shared/agent-launch/picker/agent-launch-picker'
import { isApimesForkActive } from '../../../../shared/branding/apimes-fork-mode'
import { ApimesNoModels } from '../native-chat/session/options/controls/apimes/ApimesModelPicker'

/** Why the agent's model list is short or missing, with Retry when another read can help. */
export function AgentPickerCatalogStatus({
  entry,
  message,
  retryable
}: {
  entry: AgentPickerEntry
  message: string
  retryable: boolean
}) {
  const t = useTranslate()
  const { ownerKey } = entry
  // APIMes: an empty list says so and offers the sign-ins, as the composer's picker does; a failed
  // read (often a signed-out agent whose listing errors) keeps Retry beside them.
  if (
    isApimesForkActive() &&
    entry.catalogRead !== 'pending' &&
    (entry.catalogRead === 'failed' ||
      entry.catalog.origin === 'unknown' ||
      entry.catalog.models.length === 0)
  ) {
    return (
      <ApimesNoModels
        agent={entry.agent}
        onRetry={
          entry.catalogRead === 'failed' && retryable && ownerKey
            ? () => retryAgentPickerCatalog(ownerKey, entry.agent)
            : undefined
        }
      />
    )
  }
  return (
    <div
      className="flex min-h-9 items-center gap-2 px-2.5 py-1.5 text-xs text-muted-foreground"
      role="status"
    >
      <span className="min-w-0 flex-1">{message}</span>
      {retryable && ownerKey ? (
        <Button
          type="button"
          variant="ghost"
          size="xs"
          onClick={() => retryAgentPickerCatalog(ownerKey, entry.agent)}
        >
          {t('agentPicker.retryModels', 'Retry')}
        </Button>
      ) : null}
    </div>
  )
}

const SKELETON_WIDTHS = ['46%', '58%', '40%', '52%', '36%', '48%']

/** Static model rows at the switcher's row height while the catalog loads; no animation. */
export function AgentPickerModelSkeleton({ label }: { label: string }) {
  return (
    <div role="status">
      <span className="sr-only">{label}</span>
      {SKELETON_WIDTHS.map((width) => (
        <div key={width} aria-hidden className="flex h-9 items-center px-2.5">
          <div className="palette-skeleton-static h-2.5 rounded-[4px]" style={{ width }} />
        </div>
      ))}
    </div>
  )
}
