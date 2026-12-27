import { RELAY_PROTOCOL_LIMITS } from '@apimes-cloud/relay-contract/protocol-limits'

const PHONE_APP_KEY_TTL_MS = 2 * RELAY_PROTOCOL_LIMITS.inviteTtlMs
const PHONE_APP_KEYS_MAX = 10_000

/** Phone connection id -> app key, pruned by age. */
export class PhoneAppKeys {
  private readonly keys = new Map<string, { appKey: string; at: number }>()

  constructor(private readonly now: () => number) {}

  get(connId: string): string | undefined {
    return this.keys.get(connId)?.appKey
  }

  remember(connId: string, appKey: string): void {
    const now = this.now()
    // A pairing installs its credential within the invite's life; older entries are done with.
    for (const [id, entry] of this.keys) {
      if (now - entry.at <= PHONE_APP_KEY_TTL_MS && this.keys.size < PHONE_APP_KEYS_MAX) {
        break
      }
      this.keys.delete(id)
    }
    this.keys.set(connId, { appKey, at: now })
  }
}
