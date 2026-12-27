// What a template's bot comes with, as the template page lists it: its skills, schedules made turned off,
// automations offered in its first chat, and connectors.
import { BookOpen, Clock, Info, Plug, Zap } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import { connectorServiceUnavailable } from '../connectors/bot-connectors'
import { useConnectorAccess } from '@/lib/bot-connector-access'
import { connectorPlanRowLabel } from '../connector-plan/connector-plan-copy'
import { isApimesForkActive } from '../../../../../shared/branding/apimes-fork-mode'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../shared/execution-host/execution-host'
import { BotAppBrandLogo, hasBotAppBrand } from '../apps/BotAppBrandLogo'
import {
  BOT_CONNECTOR_NAMES,
  type BotTemplate
} from '../../../../../shared/bots/create/bot-templates'
import { botTemplatePartWords } from '../../../../../shared/bots/create/bot-template-text'

export function BotTemplateComesWithHeading(): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="mb-1.5 flex items-center gap-1 text-xs font-medium text-muted-foreground">
      <h3>{t('bots.templates.comesWith', 'Comes with')}</h3>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label={t('bots.templates.comesWithHelp', 'About template schedules and setup')}
          >
            <Info className="size-3.5" aria-hidden />
          </Button>
        </TooltipTrigger>
        <TooltipContent side="top" sideOffset={4} className="max-w-xs">
          {t(
            'bots.templates.comesWithNote',
            'Schedules start turned off. Automations and connectors are set up in its first chat, once you pick the repo or channel.'
          )}
        </TooltipContent>
      </Tooltip>
    </div>
  )
}

function Row({
  icon,
  title,
  line,
  state,
  mono
}: {
  icon: React.ReactNode
  title: string
  line?: string | null
  state?: React.ReactNode
  mono?: boolean
}): React.JSX.Element {
  return (
    <li className="grid grid-cols-[16px_minmax(0,1fr)_fit-content(40%)] items-start gap-x-3 border-b border-border/60 py-2.5 last:border-b-0">
      <span className="mt-0.5 text-muted-foreground" aria-hidden>
        {icon}
      </span>
      <span className="min-w-0">
        <span className={cn('block text-sm text-foreground', mono && 'font-mono text-xs')}>
          {title}
        </span>
        {line ? <span className="block text-xs text-muted-foreground">{line}</span> : null}
      </span>
      {state ? <span className="text-right text-xs">{state}</span> : null}
    </li>
  )
}

export function BotTemplateComesWith({ template }: { template: BotTemplate }): React.JSX.Element {
  const t = useTranslate()
  const muted = (text: string) => <span className="text-muted-foreground">{text}</span>
  const words = botTemplatePartWords(template, t)
  // A new bot lives on this computer; its GitHub follows this computer's Studio subscription.
  const access = useConnectorAccess(LOCAL_EXECUTION_HOST_ID)
  const planRow = isApimesForkActive() ? connectorPlanRowLabel(access) : null
  return (
    <ul>
      {words.skills.map(({ skill, name, line }) => (
        <Row
          key={skill}
          // The folder name reads as code; a translated name reads as words.
          mono={name === skill}
          icon={<BookOpen className="size-4" />}
          title={name}
          line={line}
        />
      ))}
      {words.schedules.map((schedule) => (
        <Row
          key={schedule.id}
          icon={<Clock className="size-4" />}
          title={schedule.when}
          line={schedule.what}
          state={muted(t('bots.templates.stateOff', 'Off'))}
        />
      ))}
      {words.events.map((event) => (
        <Row
          key={event.id}
          icon={<Zap className="size-4" />}
          title={event.trigger}
          line={event.action}
          state={muted(t('bots.templates.stateFirstChat', 'First chat'))}
        />
      ))}
      {template.connectors.map((kind) => (
        <Row
          key={kind}
          icon={
            hasBotAppBrand(kind) ? (
              <BotAppBrandLogo app={{ id: kind }} size="xs" />
            ) : (
              <Plug className="size-4" />
            )
          }
          title={BOT_CONNECTOR_NAMES[kind]}
          state={
            connectorServiceUnavailable(kind, access) ? (
              muted(
                kind === 'github'
                  ? t('apimes.connectorPlan.rowOff', 'Not available yet')
                  : t('apimes.bots.wakeUnavailable', 'Event wake-ups unavailable')
              )
            ) : kind === 'github' && planRow ? (
              muted(planRow)
            ) : (
              <span className="text-foreground">
                {t('bots.templates.stateNotConnected', 'Not connected')}
              </span>
            )
          }
        />
      ))}
    </ul>
  )
}
