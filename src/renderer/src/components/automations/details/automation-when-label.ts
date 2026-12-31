import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'
import { botAutomationWhen } from '../../bots/automations/bot-automation-when'
import { hasAutomationSchedule } from '../../../../../shared/automation-event-triggers'
import type { Automation } from '../../../../../shared/automations/automation-definition'
import { formatAutomationNextRun, formatAutomationDateTime } from '../automation-page-parts'
import { formatUiAutomationSchedule } from './automation-schedule-label'
import { shownNextRunAt } from '../../../../../shared/automations/scheduling/automation-schedule-spread'
import { uiDateTimeFormat } from '@/i18n/ui-intl-formatters'

const REMINDER_TIME: Intl.DateTimeFormatOptions = {
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit'
}

export type AutomationNextRunDisplay = {
  label: string
  /** The saved occurrence behind the label, still shown once it is due. */
  scheduledAt: number | null
}

/** How often a local automation runs, in the list and on its detail page. */
export function automationCadenceLabel(
  automation: Automation,
  t: Translate = translate,
  intlLocale?: string
): string {
  if (automation.once) {
    return [t('automations.once', 'Once'), botAutomationWhen(automation)]
      .filter(Boolean)
      .join(' · ')
  }
  return automation.bot
    ? botAutomationWhen(automation)
    : formatUiAutomationSchedule(automation.rrule, t, intlLocale)
}

/** Why an automation that is on won't run: its bot is paused. */
export function automationBotPausedLabel(bot: string, t: Translate = translate): string {
  return t('automations.botPaused', '{{bot}} is paused', { bot })
}

/** What "Next run" says for a local automation, in the list and on its detail page. */
export function automationNextRunDisplay(
  automation: Automation,
  now: number,
  t: Translate = translate,
  intlLocale?: string,
  /** The name of the paused bot stopping it. */
  pausedBot?: string
): AutomationNextRunDisplay {
  if (!automation.enabled) {
    return {
      label: t('auto.components.automations.enablement.paused', 'Paused'),
      scheduledAt: null
    }
  }
  if (pausedBot) {
    return { label: automationBotPausedLabel(pausedBot, t), scheduledAt: null }
  }
  if (automation.once?.by !== undefined) {
    const scheduledAt = automation.once.by
    const formatter = uiDateTimeFormat(REMINDER_TIME, intlLocale)
    const time = formatter.resolvedOptions().hour12
      ? formatAutomationDateTime(scheduledAt, t, intlLocale)
      : formatter.format(scheduledAt)
    return {
      scheduledAt,
      label: automation.on?.length
        ? t('automations.reminderDeadline', 'By {{time}}', { time })
        : time
    }
  }
  const dueAt =
    !automation.once && hasAutomationSchedule(automation) ? automation.nextRunAt : undefined
  if (dueAt === undefined) {
    return { label: t('automations.botEvents.nextRun', 'Runs on events'), scheduledAt: null }
  }
  return {
    label: formatAutomationNextRun(shownNextRunAt(dueAt, now), now, t, intlLocale),
    scheduledAt: dueAt || null
  }
}

export function formatGrace(minutes: number, t: Translate = translate): string {
  if (minutes <= 0) {
    return t('auto.components.automations.AutomationDetail.noGrace', 'No grace')
  }
  if (minutes < 60) {
    return t('auto.components.automations.AutomationDetail.graceMinutes', '{{count}} minutes', {
      count: minutes,
      defaultValue_one: '{{count}} minute'
    })
  }
  const hours = minutes / 60
  return t('auto.components.automations.AutomationDetail.graceHours', '{{count}} hours', {
    count: hours,
    defaultValue_one: '{{count}} hour'
  })
}
