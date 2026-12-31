// Asks another computer of this account to open, and gets back a pairing code only this one can claim.
import { randomUUID } from 'node:crypto'
import { openComputerCode } from '#shared/bots/sharing/bot-team-share-seal'
import {
  computerAskPath,
  ComputerOpenAskedSchema,
  computerOpenPath,
  ComputerOpenStateSchema,
  ComputersSchema,
  type ComputerAsk,
  type ListedComputer
} from '#shared/connector-computer-contract'
import { CONNECTOR_PATHS } from '#shared/connectors/connector-cloud-paths'
import { NODE_PAIRED_E2EE_PRIMITIVES } from '#shared/remote-runtime/e2ee/node/paired-e2ee-node-primitives'
import type { InviteWake } from '../../connector-cloud/connector-invite-wake'
import type { ConnectorFailure } from '../../connector-cloud/connector-cloud-request'
import { serverNow } from '../../network/server-clock'
import type { DesktopApi } from './desktop-api'
import { signAsk } from './same-account-ask'

export type CallComputers = InviteWake['callComputers']

const ANSWER_LIMIT_MS = 45_000
const WAIT_REQUEST_MS = 40_000
const RETRY_MS = 2_000

/** The account's computers; 'off' where the cloud passes no asks on, null when the list can't be had. */
export async function listAccountComputers(
  call: CallComputers
): Promise<ListedComputer[] | 'off' | null> {
  const listed = await call(CONNECTOR_PATHS.computers, undefined, ComputersSchema, {
    method: 'GET'
  })
  if (listed.ok) {
    const { computers, unreadableKeys, complete } = listed.value
    // Rows of which none can be read never mean that there are none.
    return computers.length > 0 || (complete && unreadableKeys.length === 0) ? computers : null
  }
  return listed.status === 403 || listed.status === 404 ? 'off' : null
}

function askRefusal({ status, error }: ConnectorFailure): string {
  if (error === 'computer_outdated') {
    return error
  }
  return status === 429 ? 'too_many' : status === 404 ? 'peer_offline' : 'network'
}

const pause = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms)
    signal.addEventListener('abort', () => (clearTimeout(timer), resolve()), { once: true })
  })

/** The code the computer sealed to this one. Throws why there is none. */
export async function askForCode(
  api: Pick<DesktopApi, 'publicKey' | 'sign' | 'userId'>,
  call: CallComputers,
  computer: ListedComputer,
  own: { name: string; mark?: string; trial: boolean; pass: string },
  cancelled: AbortSignal
): Promise<string> {
  const { encodeBase64, generateKeyPair } = NODE_PAIRED_E2EE_PRIMITIVES
  const seal = generateKeyPair()
  const ask = signAsk(api, {
    v: 1,
    userId: api.userId,
    to: computer.publicKey,
    sealKey: encodeBase64(seal.publicKey),
    nonce: randomUUID(),
    issuedAt: serverNow(),
    ...own
  })
  const body: ComputerAsk = { v: 1, ask }
  const signal = AbortSignal.any([cancelled, AbortSignal.timeout(ANSWER_LIMIT_MS)])
  const asked = await call(computerAskPath(computer.computerId), body, ComputerOpenAskedSchema, {
    method: 'POST',
    signal
  })
  if (!asked.ok) {
    throw new Error(askRefusal(asked))
  }
  const { requestId } = asked.value
  while (!signal.aborted) {
    const state = await call(
      `${computerOpenPath(requestId)}?wait=1`,
      undefined,
      ComputerOpenStateSchema,
      { method: 'GET', signal, timeoutMs: WAIT_REQUEST_MS }
    )
    if (state.ok && state.value.state === 'refused') {
      const { reason } = state.value
      throw new Error(reason === 'expired' ? 'peer_offline' : reason)
    }
    if (state.ok && state.value.state === 'opened') {
      const code = openComputerCode(NODE_PAIRED_E2EE_PRIMITIVES, {
        sealSecretKey: seal.secretKey,
        sealed: state.value.sealedCode,
        requestId
      })
      if (!code) {
        throw new Error('invalid_proof')
      }
      return code
    }
    if (!state.ok && state.status !== null && state.status < 500 && state.status !== 429) {
      throw new Error('peer_offline')
    }
    if (!state.ok) {
      await pause(RETRY_MS, signal)
    }
  }
  throw new Error('peer_offline')
}
