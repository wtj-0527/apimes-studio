type LinkPlatform = {
  randomBytes: (length: number) => Uint8Array
  encodeBase64: (bytes: Uint8Array) => string
  decodeBase64: (value: string) => Uint8Array
}

// Hermes has neither Buffer nor crypto.getRandomValues, so the phone installs its own.
let platform: LinkPlatform = {
  randomBytes: (length) => globalThis.crypto.getRandomValues(new Uint8Array(length)),
  encodeBase64: (bytes) =>
    Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64'),
  decodeBase64: (value) => Buffer.from(value, 'base64')
}
export function setLinkPlatform(next: LinkPlatform) {
  platform = next
}

const encoder = new TextEncoder()
const decoder = new TextDecoder('utf-8', { ignoreBOM: true })
export const utf8 = (text: string): Uint8Array => encoder.encode(text)
export const utf8Text = (bytes: Uint8Array): string => decoder.decode(bytes)
export const randomBytes = (length: number) => platform.randomBytes(length)
export const base64 = (bytes: Uint8Array) => platform.encodeBase64(bytes)
export const fromBase64 = (value: string) => platform.decodeBase64(value)
export const base64Url = (bytes: Uint8Array) =>
  base64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
export const fromBase64Url = (value: string) =>
  fromBase64(
    value
      .replace(/-/g, '+')
      .replace(/_/g, '/')
      .padEnd(Math.ceil(value.length / 4) * 4, '=')
  )

/** Takes as long wherever two texts of one length first differ. */
export function sameText(a: string, b: string): boolean {
  let differs = a.length ^ b.length
  for (let i = 0; i < a.length; i++) {
    differs |= a.charCodeAt(i) ^ b.charCodeAt(i)
  }
  return differs === 0
}
