import { mesCloud } from '../../../../../shared/branding/mes-cloud'
import { INITIAL_TELEGRAM_SETUP_STEP, type TelegramSetupStep } from './telegram-setup-step'

/** Mes fork layer: the QR one-tap pairing goes through Orca's connector service, which APIMes
 *  Studio does not have (mesCloud().connectorUrl is null), so setup opens on the bot-token step. */
export function mesTelegramInitialSetupStep(): TelegramSetupStep {
  return mesCloud().connectorUrl !== null
    ? INITIAL_TELEGRAM_SETUP_STEP
    : { kind: 'token', error: null }
}
