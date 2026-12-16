import { isApimesForkActive } from '../../../../../shared/branding/apimes-fork-mode'
import { INITIAL_TELEGRAM_SETUP_STEP, type TelegramSetupStep } from './telegram-setup-step'

/** APIMes fork layer: the QR one-tap pairing goes through Orca's connector service, which APIMes'
 *  own connector doesn't implement, so setup opens on the bot-token step. */
export function apimesTelegramInitialSetupStep(): TelegramSetupStep {
  return isApimesForkActive() ? { kind: 'token', error: null } : INITIAL_TELEGRAM_SETUP_STEP
}
