// Proof that a computer's device key belongs to a sign-in of the account: the website binds the key to
// the sign-in and signs that, so nobody who only passes this computer's requests on can claim to be it.
import { createHash } from 'node:crypto'
import * as z from 'zod'
import { lazyZodSchema } from '#shared/schema/lazy-zod-schema'
import type { connectorAccountCloudCall } from '../../connector-cloud/connector-token-mint'
import { serverNow } from '../../network/server-clock'
import { ServicePassVerifier } from '../../phone-account-access/service-pass-verifier'
import type { DesktopApi } from './desktop-api'

const REFUSED_MS = 10 * 60_000
const SPARE_MS = 30_000
const RETRY_MS = 30_000
const TIMEOUT_MS = 14_000

const DesktopPassClaims = lazyZodSchema(() =>
  z.object({
    iss: z.string().min(1),
    aud: z.literal('apimes-desktop-pass'),
    purpose: z.literal('desktop-pass'),
    sub: z.string().min(1).max(128),
    sid: z.string().min(1).max(256),
    desktopKey: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
    /** Where its sign-ins came from; the same after it signs in again without its person. */
    logins: z.array(z.string().min(1).max(300)).min(1).max(16),
    iat: z.number().int().positive(),
    exp: z.number().int().positive()
  })
)
const Token = lazyZodSchema(() =>
  z.object({ token: z.string().min(1).max(4096), expiresAt: z.number() })
)
type Token = z.infer<typeof Token>
const Bound = lazyZodSchema(() => z.object({ desktopPass: Token }))

/** A checked pass: whose it is, and the key, sign-in and sign-in origins it names. */
export type DesktopPass = { userId: string; deviceKey: string; session: string; logins: string[] }
export type DesktopProof = {
  /** This computer's pass. Throws `sign_in_again`, `direct_unavailable` or `network`. */
  own: () => Promise<string>
  read: (pass: string) => Promise<DesktopPass | 'bad_pass' | 'try_again'>
}

type KeyProofDeps = {
  api: Pick<DesktopApi, 'publicKey' | 'sign'>
  origin: string
  /** Runs with the newest session, refreshed first when due. */
  account: ReturnType<typeof connectorAccountCloudCall>
  /** The APIMes key this computer signed in with, if it did. */
  apimesKey: () => string | null
  fetchImpl: typeof globalThis.fetch
}

export class DesktopKeyProof implements DesktopProof {
  private readonly passes: ServicePassVerifier<z.infer<typeof DesktopPassClaims>>
  private bound: { accessToken: string; pass: Token } | undefined
  private refused: { accessToken: string; reason: string; until: number } | undefined
  private binding: Promise<string> | undefined
  private retry: ReturnType<typeof setTimeout> | undefined

  constructor(private readonly deps: KeyProofDeps) {
    this.passes = new ServicePassVerifier({
      origin: deps.origin,
      fetchImpl: deps.fetchImpl,
      read: (claims) => DesktopPassClaims.safeParse(claims).data
    })
  }

  own(): Promise<string> {
    this.binding ??= this.find().finally(() => (this.binding = undefined))
    return this.binding
  }

  async read(pass: string): Promise<DesktopPass | 'bad_pass' | 'try_again'> {
    const read = await this.passes.verify(pass)
    if (typeof read === 'string') {
      return read === 'try_again' ? read : 'bad_pass'
    }
    const { sub, desktopKey, sid, logins } = read.claims
    return { userId: sub, deviceKey: desktopKey, session: sid, logins }
  }

  private async find(): Promise<string> {
    const found = await this.deps
      .account(async (accessToken, _origin, session) => {
        const issued = Token.safeParse(session.desktopPass).data
        if (issued && this.counts(issued) && this.isForThisKey(issued.token)) {
          return issued.token
        }
        if (this.bound?.accessToken === accessToken && this.counts(this.bound.pass)) {
          return this.bound.pass.token
        }
        return await this.bind(accessToken, Token.safeParse(session.desktopKeyTicket).data)
      })
      .catch((error: unknown) => {
        throw error instanceof ProofError ? error : new Error('network')
      })
    if (found.status !== 'ok') {
      throw new Error('sign_in_again')
    }
    return found.value
  }

  private counts(pass: Token) {
    return pass.expiresAt > serverNow() + SPARE_MS
  }

  // The website signed it for this sign-in; only a device key that was lost here differs.
  private isForThisKey(token: string) {
    try {
      const claims: unknown = JSON.parse(
        Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8')
      )
      return DesktopPassClaims.safeParse(claims).data?.desktopKey === this.deps.api.publicKey
    } catch {
      return false
    }
  }

  private async bind(accessToken: string, ticket: Token | undefined): Promise<string> {
    const { api, origin, apimesKey, fetchImpl } = this.deps
    const { refused } = this
    if (refused?.accessToken === accessToken && refused.until > performance.now()) {
      throw new ProofError(refused.reason)
    }
    const issuedAt = serverNow()
    const hash = createHash('sha256').update(accessToken).digest('hex')
    const signed = Buffer.from(`apimes-desktop-key-v1\n${api.publicKey}\n${issuedAt}\n${hash}`)
    const isTicketGood = ticket !== undefined && ticket.expiresAt > issuedAt
    const credential = isTicketGood ? ticket.token : apimesKey()
    const response = await fetchImpl(`${origin}/v1/desktop/auth/desktop-key`, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: {
        'content-type': 'application/json',
        // Asked without one too: the answer tells an older website from a sign-in that must be renewed.
        ...(credential ? { authorization: `Bearer ${credential}` } : {})
      },
      body: JSON.stringify({
        accessToken,
        publicKey: api.publicKey,
        issuedAt,
        signature: Buffer.from(api.sign(signed)).toString('base64url')
      })
    }).catch((error: unknown) => {
      this.retryWhile(isTicketGood)
      throw error
    })
    if (response.ok) {
      const { desktopPass } = Bound.parse(await response.json())
      this.bound = { accessToken, pass: desktopPass }
      return desktopPass.token
    }
    const reason =
      response.status === 404
        ? 'direct_unavailable'
        : response.status === 401 || response.status === 409
          ? 'sign_in_again'
          : undefined
    if (!reason) {
      this.retryWhile(isTicketGood)
      throw new ProofError('network')
    }
    this.refused = { accessToken, reason, until: performance.now() + REFUSED_MS }
    throw new ProofError(reason)
  }

  /** A browser sign-in's ticket lasts minutes; unused, its person would have to sign in again. */
  private retryWhile(isTicketGood: boolean) {
    if (isTicketGood && !this.retry) {
      this.retry = setTimeout(() => {
        this.retry = undefined
        void this.own().catch(() => {})
      }, RETRY_MS)
      this.retry.unref?.()
    }
  }
}

class ProofError extends Error {}
