import * as z from 'zod'
import { lazyZodSchema } from '../../../src/shared/schema/lazy-zod-schema'
import { phoneOs, resolveMobileDeviceLabel } from '../host-credentials/mobile-device-label'
import { encodeBase64Bytes } from '../transport/encryption/base64-byte-codec'
import { generateKeyPair } from '../transport/encryption/e2ee'
import { ComputerKeys } from './computers/computer-keys'
import type { PhoneSession, SignInAttempt } from './phone-account-store'
import { phoneId } from './phone-id'
import { askService, type ServiceAnswer } from './service-request'
import { PHONE_CLIENT_ID, PHONE_PROFILE_ID, SIGN_IN_RETURN_ADDRESS } from './sign-in-page'

// A new phone shows an empty page until this answers.
const OPEN_TIMEOUT_MS = 3_000
// The service locks the account before it answers.
const DELETION_TIMEOUT_MS = 60_000

const SessionAnswer = lazyZodSchema(() =>
  z.object({
    accessToken: z.string().min(1),
    refreshToken: z.string().min(1),
    expiresAt: z.number(),
    cloud: z.object({ userId: z.string().min(1), email: z.string().min(1) }),
    phonePass: z.object({ token: z.string(), expiresAt: z.number() }).optional(),
    computerKeys: ComputerKeys.optional().catch(undefined)
  })
)
const Client = lazyZodSchema(() =>
  z.object({
    clientId: z.literal(PHONE_CLIENT_ID),
    accountDeletion: z.boolean().optional().catch(undefined)
  })
)
const Refused = lazyZodSchema(() => z.object({ error: z.literal('invalid_token') }))
const SignedOut = lazyZodSchema(() => z.object({ ok: z.literal(true) }))
const Unknown = lazyZodSchema(() => z.object({ error: z.literal('unknown_refresh_token') }))
const Ended = lazyZodSchema(() => z.object({ error: z.literal('invalid_refresh_token') }))

/** How the account's device list shows this phone. */
async function thisPhone(): Promise<{ name: string; os: string; machineId?: string }> {
  return { name: resolveMobileDeviceLabel(), os: phoneOs(), machineId: await phoneId() }
}

/** What the service offers phones besides signing in. */
export type PhoneClient = { deletesAccounts: boolean }

function readSession(
  answer: ServiceAnswer,
  phoneKey: PhoneSession['phoneKey']
): PhoneSession | null {
  const session = answer.status === 200 ? SessionAnswer.safeParse(answer.body).data : undefined
  if (!session) {
    return null
  }
  const { accessToken, refreshToken, expiresAt, cloud, phonePass, computerKeys } = session
  const refreshedAt = Date.now()
  return {
    userId: cloud.userId,
    email: cloud.email,
    accessToken,
    refreshToken,
    refreshedAt,
    // Both by the service's clock when it says its time.
    accessTokenLifeMs: expiresAt - (Date.parse(answer.date ?? '') || refreshedAt),
    phoneKey,
    phonePass,
    computerKeys
  }
}

/** The sign-in service's routes for a phone. Nothing here logs: every body and address holds a secret. */
export function signInService(serviceUrl: string) {
  const call = (
    path: string,
    body?: object,
    options?: { timeoutMs?: number; accessToken?: string }
  ) => askService(`${serviceUrl}/v1/desktop/${path}`, { body, ...options })

  return {
    /** False when the service takes no phone sign-ins; null when it can't be asked. */
    async readClient(): Promise<PhoneClient | false | null> {
      const { status, body } = await call(`auth/clients/${PHONE_CLIENT_ID}`, undefined, {
        timeoutMs: OPEN_TIMEOUT_MS
      })
      const client = status === 200 ? Client.safeParse(body).data : undefined
      return client
        ? { deletesAccounts: client.accountDeletion === true }
        : status === 404
          ? false
          : null
    },

    async signIn(
      { state, nonce, codeVerifier }: SignInAttempt,
      code: string
    ): Promise<PhoneSession | 'unreachable' | 'failed'> {
      const { publicKey, secretKey } = generateKeyPair()
      const phoneKey = {
        publicKeyB64: encodeBase64Bytes(publicKey),
        secretKeyB64: encodeBase64Bytes(secretKey)
      }
      const answer = await call('auth/session', {
        code,
        codeVerifier,
        nonce,
        state,
        redirectUri: SIGN_IN_RETURN_ADDRESS,
        localProfileId: PHONE_PROFILE_ID,
        phoneKey: phoneKey.publicKeyB64,
        deviceName: resolveMobileDeviceLabel(),
        device: await thisPhone()
      })
      return readSession(answer, phoneKey) ?? (answer.status === null ? 'unreachable' : 'failed')
    },

    /** `ended` only on the service's own word; an outage or a proxy never signs anyone out. `unanswered`:
     *  the service may have replaced the token all the same. */
    async refresh({
      refreshToken,
      phoneKey
    }: PhoneSession): Promise<PhoneSession | 'ended' | 'unanswered' | 'unavailable'> {
      const answer = await call('auth/refresh', {
        refreshToken,
        phoneKey: phoneKey.publicKeyB64,
        device: await thisPhone()
      })
      if (answer.status === 401 && Ended.safeParse(answer.body).success) {
        return 'ended'
      }
      const { status } = answer
      const lost = status === null || status === 200 || status >= 500
      return readSession(answer, phoneKey) ?? (lost ? 'unanswered' : 'unavailable')
    },

    /** Says this phone is in use, and what it runs now: the app or its system may be newer than the sign-in. False only when the token is refused; an older service has no such route. */
    async seen(accessToken: string): Promise<boolean> {
      const { status, body } = await call(
        'auth/seen',
        { device: await thisPhone() },
        { accessToken }
      )
      return !(status === 401 && Refused.safeParse(body).success)
    },

    /**
     * Works with a token that was refreshed meanwhile too: the service ends the whole sign-in. `unheard`
     * unless the service itself answered; `unknown` when it knows no such sign-in, now or later.
     */
    async signOut(refreshToken: string): Promise<'ended' | 'unknown' | 'unheard'> {
      const { status, body } = await call('auth/logout', { refreshToken })
      if (status === 200 && SignedOut.safeParse(body).success) {
        return 'ended'
      }
      return status === 401 && Unknown.safeParse(body).success ? 'unknown' : 'unheard'
    },

    /** Null for any answer that is not clearly the keys; `refused`: not with this token. */
    async computerKeys(accessToken: string): Promise<ComputerKeys | 'refused' | null> {
      const { status, body } = await call('computer-keys', undefined, { accessToken })
      const keys = status === 200 && ComputerKeys.safeParse(body).data
      return status === 401 ? 'refused' : keys || null
    },

    /** Asks what stops the deletion, or starts it. */
    deletion: (accessToken: string, start?: { email: string; refreshToken: string }) =>
      call('account/deletion', start, { accessToken, timeoutMs: DELETION_TIMEOUT_MS })
  }
}

export type SignInService = ReturnType<typeof signInService>
