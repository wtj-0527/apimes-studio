import type * as z from 'zod'
import { openComputerCode } from '../../../../src/shared/bots/sharing/bot-team-share-seal'
import {
  ComputerOpenAskedSchema,
  computerOpenPath,
  ComputerOpenStateSchema,
  ComputersSchema,
  type ComputerOpenAsk,
  type ListedComputer
} from '../../../../src/shared/connector-computer-contract'
import { phoneConfirmDigits } from '../../../../src/shared/apimes/phone-confirm'
import { CONNECTOR_PATHS } from '../../../../src/shared/connectors/connector-cloud-paths'
import type { PairingOffer } from '../../../../src/shared/remote-runtime/pairing/mobile-relay-pairing-offer'
import { resolveMobileDeviceLabel } from '../../host-credentials/mobile-device-label'
import { decodePairingUrl } from '../../pairing/pairing'
import { decodeBase64Bytes } from '../../transport/encryption/base64-byte-codec'
import { MOBILE_PAIRED_E2EE_PRIMITIVES } from '../../transport/encryption/mobile-paired-e2ee-primitives'
import type { PhoneAccount, PhoneToken } from '../phone-account'
import { askService, type ServiceAnswer } from '../service-request'
import { RENEWABLE } from './phone-pass'

// The service holds a wait for 15 s.
const WAIT_TIMEOUT_MS = 25_000
const POLL_PAUSE_MS = 1_000
const BUSY_PAUSE_MS = 10_000
// How long the service keeps a request, and then its answer.
const ASK_MS = 2 * 60_000
const ANSWER_KEPT_MS = 60_000

/**
 * `company-rule`: the computer's company allows no phone. `declined`, `no-answer`: what the person there
 * did. `offline`: the computer never answered. `failed`: trying again may help.
 */
export type OpenRefusal =
  | 'company-rule'
  | 'access-off'
  | 'declined'
  | 'no-answer'
  | 'phones-full'
  | 'offline'
  | 'signed-out'
  | 'unreachable'
  | 'cancelled'
  | 'failed'

type Tokens = Pick<PhoneAccount, 'freshToken'>
type Token = Extract<PhoneToken, { status: 'ok' }>

/** Null when the list could not be had, whatever the reason: never the same as an empty one. */
export async function listComputers(
  serviceUrl: string,
  account: Tokens
): Promise<ListedComputer[] | null> {
  let token = await account.freshToken()
  for (let tries = 0; tries < 2 && token.status === 'ok'; tries++) {
    const { accessToken } = token
    const { status, body } = await askService(serviceUrl + CONNECTOR_PATHS.computers, {
      accessToken
    })
    if (status !== 401) {
      return (status === 200 && ComputersSchema.safeParse(body).data?.computers) || null
    }
    token = await account.freshToken(accessToken)
  }
  return null
}

/** A request a computer may still be asking its person about; a repeated tap waits on it, not a new one. */
export type KeptAsk = { requestId: string; until: number }

/** The computer's own pairing code. `onAsked` gets the two digits the computer shows for this request.
 *  `kept` holds the request until the computer has answered it, also when the wait is left. */
export async function askForCode(
  serviceUrl: string,
  account: Tokens,
  computerId: string,
  signal: AbortSignal,
  onAsked: (digits: string) => void = () => {},
  kept: { ask: KeptAsk | null } = { ask: null }
): Promise<PairingOffer | OpenRefusal> {
  let refusedToken: string | undefined
  while (!signal.aborted) {
    const token = await account.freshToken(refusedToken)
    if (token.status !== 'ok') {
      return token.status === 'signed-out' ? 'signed-out' : 'unreachable'
    }
    const answer = await askOnce(serviceUrl, account, token, computerId, signal, onAsked, kept)
    if (signal.aborted) {
      break
    }
    if (answer === 'renew' && refusedToken === undefined) {
      refusedToken = token.accessToken
    } else if (answer === 'busy') {
      refusedToken = undefined
      await pause(BUSY_PAUSE_MS, signal)
    } else {
      return answer === 'renew' ? 'failed' : answer
    }
  }
  return 'cancelled'
}

async function askOnce(
  serviceUrl: string,
  account: Tokens,
  token: Token,
  computerId: string,
  signal: AbortSignal,
  onAsked: (digits: string) => void,
  kept: { ask: KeptAsk | null }
): Promise<PairingOffer | OpenRefusal | 'busy' | 'renew'> {
  const { accessToken, phoneKey, phonePass } = token
  const isEarlier = kept.ask !== null && kept.ask.until > Date.now()
  if (!kept.ask || !isEarlier) {
    kept.ask = null
    const ask: ComputerOpenAsk = {
      v: 1,
      sealKey: phoneKey.publicKeyB64,
      phonePass: phonePass?.token,
      deviceName: resolveMobileDeviceLabel()
    }
    const path = `${CONNECTOR_PATHS.computers}/${encodeURIComponent(computerId)}/open`
    const asked = await askService(serviceUrl + path, { body: ask, accessToken, signal })
    const request = read(asked, ComputerOpenAskedSchema)
    if (!request) {
      return withoutAnswer(asked)
    }
    const { requestId, serverNow, expiresAt = serverNow + ASK_MS } = request
    kept.ask = { requestId, until: Date.now() + (expiresAt - serverNow) + ANSWER_KEPT_MS }
  }
  const { requestId, until } = kept.ask
  onAsked(phoneConfirmDigits(phoneKey.publicKeyB64, requestId))
  const end = <T>(answer: T): T => {
    kept.ask = null
    return answer
  }
  let waitToken = accessToken
  while (!signal.aborted) {
    const url = `${serviceUrl}${computerOpenPath(requestId)}?wait=1`
    const waited = await askService(url, {
      accessToken: waitToken,
      signal,
      timeoutMs: WAIT_TIMEOUT_MS
    })
    if (signal.aborted) {
      break
    }
    const state = read(waited, ComputerOpenStateSchema)
    if (state?.state === 'opened') {
      const code = openComputerCode(MOBILE_PAIRED_E2EE_PRIMITIVES, {
        sealSecretKey: decodeBase64Bytes(phoneKey.secretKeyB64),
        sealed: state.sealedCode,
        requestId
      })
      return end((code && decodePairingUrl(code)) || 'failed')
    }
    // Switching apps or networks breaks a wait, not the request: its computer may still say yes. One that
    // ended with nobody deciding is asked anew by this tap.
    const isUndecided = state?.state === 'refused' && UNDECIDED.includes(state.reason)
    if (isEarlier && (waited.status === 404 || isUndecided)) {
      kept.ask = null
      return askOnce(
        serviceUrl,
        account,
        { ...token, accessToken: waitToken },
        computerId,
        signal,
        onAsked,
        kept
      )
    }
    if (state?.state === 'refused') {
      return end(refusal(state.reason))
    }
    if (!state && !isPassing(waited)) {
      return end(withoutAnswer(waited))
    }
    if (!state && Date.now() >= until) {
      return end('unreachable')
    }
    if (waited.status === 401) {
      const next = await account.freshToken(waitToken)
      if (next.status === 'signed-out') {
        return end('signed-out')
      }
      if (next.status === 'ok' && next.accessToken === waitToken) {
        return end('failed')
      }
      waitToken = next.status === 'ok' ? next.accessToken : waitToken
    }
    // The service answers at once when it holds another wait of this phone.
    await pause(waited.status === 429 ? BUSY_PAUSE_MS : POLL_PAUSE_MS, signal)
  }
  return 'cancelled'
}

/** An answer that says nothing about the request itself. */
function isPassing({ status }: ServiceAnswer): boolean {
  return status === null || status === 401 || status === 429 || status >= 500
}

const UNDECIDED = ['confirm_timeout', 'expired']

const REFUSALS: Partial<Record<string, OpenRefusal>> = {
  company_rule: 'company-rule',
  phone_access_off: 'access-off',
  confirm_declined: 'declined',
  confirm_timeout: 'no-answer',
  phones_full: 'phones-full',
  // The cloud's own: no computer answered at all.
  expired: 'offline'
}

/** Why a computer refused, in the phone's words; one this app doesn't know yet is a failure. */
export function refusalOf(reason: string): OpenRefusal {
  return REFUSALS[reason] ?? 'failed'
}

function refusal(reason: string): OpenRefusal | 'renew' {
  return RENEWABLE.includes(reason) ? 'renew' : refusalOf(reason)
}

function withoutAnswer({ status }: ServiceAnswer): 'unreachable' | 'renew' | 'busy' | 'failed' {
  if (status === null) {
    return 'unreachable'
  }
  return status === 401 ? 'renew' : status === 429 ? 'busy' : 'failed'
}

function read<T>({ status, body }: ServiceAnswer, schema: z.ZodType<T>): T | undefined {
  return status === 200 || status === 202 ? schema.safeParse(body).data : undefined
}

function pause(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) {
    return Promise.resolve()
  }
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer)
      signal.removeEventListener('abort', done)
      resolve()
    }
    const timer = setTimeout(done, ms)
    signal.addEventListener('abort', done)
  })
}
