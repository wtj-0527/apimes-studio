import { apimesCloud } from '../../../../../shared/branding/apimes-cloud'
import { INITIAL_TELEGRAM_SETUP_STEP, type TelegramSetupStep } from './telegram-setup-step'

/** APIMes fork layer: the QR one-tap pairing goes through Orca's connector service, which APIMes
 *  Studio does not have (apimesCloud().connectorUrl is null), so setup opens on the bot-token step. */
export function apimesTelegramInitialSetupStep(): TelegramSetupStep {
  return apimesCloud().connectorUrl !== null
    ? INITIAL_TELEGRAM_SETUP_STEP
    : { kind: 'token', error: null }
}
