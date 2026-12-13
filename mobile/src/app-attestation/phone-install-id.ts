// APIMes fork layer: a random id this app install keeps for good. The phone sends it to the relay
// (x-apimes-phone-install) so a phone pairing the same desktop again replaces its earlier pairing
// there instead of taking another place under the account's paired-phone limit. It names the
// install, not the person: it never leaves our relay and the paired desktops.
// Android derives it from ANDROID_ID (hashed in the native module), which survives a reinstall;
// SecureStore alone loses it there, so every reinstall paired as another phone. Elsewhere, and in
// binaries without that function, it is random and kept in SecureStore (iOS keeps it across
// reinstalls in the keychain).

const ID_PATTERN = /^[A-Za-z0-9_-]{22,64}$/

export type PhoneInstallIdDeps = {
  load: () => Promise<string | null>
  save: (id: string) => Promise<void>
  randomBytes: (length: number) => Uint8Array
  /** An id the platform keeps across reinstalls, or null. */
  stable?: () => string | null
}

export type PhoneInstallId = {
  /** The id once loaded or created; null before. */
  current: () => string | null
  /** Loads the stored id, or creates and stores one. */
  ensure: () => Promise<string>
}

function toBase64Url(bytes: Uint8Array): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'
  let out = ''
  let bits = 0
  let value = 0
  for (const byte of bytes) {
    value = (value << 8) | byte
    bits += 8
    while (bits >= 6) {
      bits -= 6
      out += alphabet[(value >> bits) & 63]
    }
  }
  return bits > 0 ? out + alphabet[(value << (6 - bits)) & 63] : out
}

function readStable(deps: PhoneInstallIdDeps): string | null {
  try {
    const value = deps.stable?.() ?? null
    return value && ID_PATTERN.test(value) ? value : null
  } catch {
    return null
  }
}

export function createPhoneInstallId(deps: PhoneInstallIdDeps): PhoneInstallId {
  let id: string | null = null
  let pending: Promise<string> | null = null
  return {
    current: () => id,
    ensure: () => {
      if (id) {
        return Promise.resolve(id)
      }
      pending ??= (async () => {
        const stable = readStable(deps)
        if (stable) {
          id = stable
          if ((await deps.load().catch(() => null)) !== stable) {
            await deps.save(stable).catch(() => undefined)
          }
          return stable
        }
        const stored = await deps.load().catch(() => null)
        if (stored && ID_PATTERN.test(stored)) {
          id = stored
          return stored
        }
        const created = toBase64Url(deps.randomBytes(24))
        // A failed save still names this run; the next launch tries again with a new id.
        await deps.save(created).catch(() => undefined)
        id = created
        return created
      })().finally(() => {
        pending = null
      })
      return pending
    }
  }
}
