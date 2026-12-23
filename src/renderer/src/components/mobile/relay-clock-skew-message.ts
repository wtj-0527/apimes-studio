import { getIntlLocaleForCopy, translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'

export function relayClockSkewMessage(clockOffsetMs: number, t: Translate = translate): string {
  const seconds = Math.round(Math.abs(clockOffsetMs) / 1000)
  const unit =
    seconds >= 86400 ? 'day' : seconds >= 3600 ? 'hour' : seconds >= 60 ? 'minute' : 'second'
  const divisor = { day: 86400, hour: 3600, minute: 60, second: 1 }[unit]
  const duration = new Intl.NumberFormat(
    getIntlLocaleForCopy('auto.components.mobile.relayClockSkewMessage.message'),
    { style: 'unit', unit, unitDisplay: 'long' }
  ).format(Math.round(seconds / divisor))
  return t(
    'auto.components.mobile.relayClockSkewMessage.message',
    "Your computer's clock is off by about {{duration}}. Turn on automatic time, then retry.",
    { duration }
  )
}
