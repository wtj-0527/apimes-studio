// Mes fork layer (docs/mes/FORK.md): one block per Token Plan the APIMes key covers, like the
// APIMes Token Plan page, instead of only the tightest window across them.
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import { apimesWindowLabel } from '@/components/provider-accounts/apimes-usage-window-label'
import type {
  ApimesUsage,
  ApimesUsageWindow
} from '../../../../../../shared/mes/apimes/apimes-agent-routing'

type Props = {
  usage: ApimesUsage
  numbers: Intl.NumberFormat
  formatReset: (iso: string | null) => string
}

function WindowBar({
  window,
  numbers,
  formatReset
}: Omit<Props, 'usage'> & { window: ApimesUsageWindow }): React.JSX.Element {
  const t = useTranslate()
  const exhausted = window.usedPercent >= 100
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="font-medium">{apimesWindowLabel(t, window.window)}</span>
        <span className={cn('text-muted-foreground', exhausted && 'text-destructive')}>
          {t('mes.apimes.used', '{{percent}}% used', {
            percent: numbers.format(Math.round(window.usedPercent))
          })}
          {window.resetAt
            ? ` · ${t('mes.apimes.resets', 'resets {{time}}', {
                time: formatReset(window.resetAt)
              })}`
            : ''}
        </span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-muted">
        <div
          className={cn('h-full rounded-full', exhausted ? 'bg-destructive' : 'bg-foreground/70')}
          style={{ width: `${window.usedPercent}%` }}
        />
      </div>
    </div>
  )
}

export function ApimesUsagePlans({ usage, numbers, formatReset }: Props): React.JSX.Element {
  const t = useTranslate()
  // A single-seat key reports its own windows; the unified key reports every seat.
  const plans =
    usage.seats.length > 0
      ? usage.seats
      : [
          {
            id: 'key',
            name: usage.planName ?? t('mes.apimes.plan', 'Token Plan'),
            orderNo: null,
            windows: usage.windows
          }
        ]
  return (
    <div className="space-y-3">
      {plans.map((plan) => (
        <div key={plan.id} className="space-y-2">
          <div className="flex items-baseline gap-2 text-xs">
            <span className="font-medium">{plan.name}</span>
            {plan.orderNo ? (
              <span className="font-mono text-[11px] text-muted-foreground">{plan.orderNo}</span>
            ) : null}
          </div>
          {plan.windows.map((window) => (
            <WindowBar
              key={window.window}
              window={window}
              numbers={numbers}
              formatReset={formatReset}
            />
          ))}
        </div>
      ))}
    </div>
  )
}
