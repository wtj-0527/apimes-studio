// Proves the signed-in account's own email with a code: invites are found by a verified email only.
import * as z from 'zod'
import type {
  AccountEmailCodeResult,
  AccountEmailConfirmResult,
  AccountInviteProofResult
} from '#shared/apimes/account-email'
import { lazyZodSchema } from '#shared/schema/lazy-zod-schema'
import { mainSessionFetch } from '../../network/main-session-fetch'
import { readCloudErrorCode } from '../../orca-profiles/cloud-auth/cloud-error-code'
import { OrcaCloudRequestError } from '../../orca-profiles/cloud-auth/profile-cloud-request-error'
import type { BotInviteCloudCall } from '../team-share/bot-invite-email'

const PATH = '/v1/desktop/auth/email-verification'
const TIMEOUT_MS = 15_000

const Sent = lazyZodSchema(() => z.object({ email: z.string().min(1).max(320) }))
const Verified = lazyZodSchema(() => z.object({ verified: z.literal(true) }))

type Answer = { ok: true; body: unknown } | { ok: false; status: number; code: string | undefined }

async function post(
  call: BotInviteCloudCall | null,
  path: string,
  body: object,
  fetchImpl: typeof fetch
): Promise<Answer | 'signed-out' | 'failed'> {
  if (!call) {
    return 'signed-out'
  }
  try {
    const result = await call(async (accessToken, apiBaseUrl): Promise<Answer> => {
      const response = await fetchImpl(`${apiBaseUrl}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${accessToken}` },
        body: JSON.stringify(body),
        redirect: 'error',
        signal: AbortSignal.timeout(TIMEOUT_MS)
      })
      if (response.status === 401) {
        throw new OrcaCloudRequestError(401)
      }
      return response.ok
        ? { ok: true, body: await response.json().catch(() => null) }
        : { ok: false, status: response.status, code: await readCloudErrorCode(response) }
    })
    return result.status === 'ok' ? result.value : 'signed-out'
  } catch {
    // Never the error itself: it may name the address.
    console.warn('[account] email verification request failed')
    return 'failed'
  }
}

export async function sendAccountEmailCode(
  call: BotInviteCloudCall | null,
  fetchImpl: typeof fetch = mainSessionFetch
): Promise<AccountEmailCodeResult> {
  const answer = await post(call, PATH, {}, fetchImpl)
  if (typeof answer === 'string') {
    return { status: answer }
  }
  if (!answer.ok) {
    return {
      status:
        answer.code === 'no_email' ? 'no-email' : answer.status === 429 ? 'too-often' : 'failed'
    }
  }
  const sent = Sent.safeParse(answer.body)
  return sent.success ? { status: 'sent', email: sent.data.email } : { status: 'failed' }
}

export async function confirmAccountEmailCode(
  call: BotInviteCloudCall | null,
  code: string,
  fetchImpl: typeof fetch = mainSessionFetch
): Promise<AccountEmailConfirmResult> {
  const answer = await post(call, `${PATH}/confirm`, { code }, fetchImpl)
  if (typeof answer === 'string') {
    return { status: answer }
  }
  if (!answer.ok) {
    return {
      status:
        answer.code === 'invalid_code'
          ? 'wrong-code'
          : answer.status === 429
            ? 'too-often'
            : 'failed'
    }
  }
  return { status: Verified.safeParse(answer.body).success ? 'verified' : 'failed' }
}

const INVITE_REFUSALS: ReadonlyMap<string | undefined, AccountInviteProofResult['status']> =
  new Map([
    ['invite_invalid', 'link-ended'],
    ['invite_expired', 'link-ended'],
    ['invite_used', 'link-ended'],
    ['wrong_account', 'wrong-account'],
    ['disabled', 'disabled']
  ])

function inviteRefusal(
  status: number,
  code: string | undefined
): AccountInviteProofResult['status'] {
  const known = INVITE_REFUSALS.get(code)
  if (known) {
    return known
  }
  if (status === 429) {
    return 'too-often'
  }
  return status === 404 || (code === undefined && status < 500) ? 'unsupported' : 'failed'
}

/**
 * Proves the email with the token from an invite email's link. An ended link still counts once the
 * account turns out to be verified: its first answer may have been lost.
 */
export async function proveAccountEmailByInvite(args: {
  call: BotInviteCloudCall | null
  token: string
  refreshAccount: () => Promise<unknown>
  /** Undefined when the server doesn't say, so it asks for no proof. */
  emailVerified: () => boolean | undefined
  fetchImpl?: typeof fetch
}): Promise<AccountInviteProofResult> {
  const { token, fetchImpl = mainSessionFetch } = args
  const answer = await post(args.call, `${PATH}/invite`, { token }, fetchImpl)
  if (typeof answer === 'string') {
    return { status: answer }
  }
  const status = !answer.ok
    ? inviteRefusal(answer.status, answer.code)
    : Verified.safeParse(answer.body).success
      ? 'verified'
      : 'unsupported'
  if (status !== 'verified' && status !== 'link-ended' && status !== 'unsupported') {
    return { status }
  }
  await args.refreshAccount().catch(() => {})
  const verified = args.emailVerified()
  return {
    status:
      verified === true || (status === 'unsupported' && verified === undefined)
        ? 'verified'
        : status
  }
}
