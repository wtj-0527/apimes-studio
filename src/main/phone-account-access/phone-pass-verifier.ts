// Checks a phone's pass, which the sign-in service signs.
import { PhonePassClaimsSchema } from '../../../cloud/packages/connector-contract/src/phone-pass'
import type { PhonePassClaims } from '../../../cloud/packages/connector-contract/src/phone-pass'
import { ServicePassVerifier, type PassProblem } from '../network/service-pass-verifier'

/** `until`: when it stops counting, on this computer's clock. */
export type PhonePass = { accountId: string; sessionId: string; phoneKey: string; until: number }
export type PhonePassProblem = PassProblem

export class PhonePassVerifier {
  private readonly passes: ServicePassVerifier<PhonePassClaims>

  constructor(service: { origin: string; fetchImpl: typeof globalThis.fetch }) {
    this.passes = new ServicePassVerifier({
      ...service,
      read: (claims) => PhonePassClaimsSchema.safeParse(claims).data
    })
  }

  async verify(token: string | undefined): Promise<PhonePass | PhonePassProblem> {
    const read = await this.passes.verify(token)
    if (typeof read === 'string') {
      return read
    }
    const { sub, sid, phoneKey } = read.claims
    return { accountId: sub, sessionId: sid, phoneKey, until: read.until }
  }
}
