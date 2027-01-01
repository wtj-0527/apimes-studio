import {
  AUTOMATION_RUN_COPY,
  type SayAutomationRun
} from '../../../src/shared/automations/automation-run-row-copy'
import type { Translate } from '../i18n/mobile-i18n'

/** An automation row's phrase in the phone's language, under the desktop's keys; phrases only the desktop says have no phone copy. */
export function mobileAutomationRunSay(t: Translate): SayAutomationRun {
  return (key, params) =>
    t(`components.native-chat.automationRun.${key}`, AUTOMATION_RUN_COPY[key], params)
}
