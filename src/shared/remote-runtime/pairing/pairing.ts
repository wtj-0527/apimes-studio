import {
  PAIRING_OFFER_VERSION,
  PairingOfferSchema,
  createPairingOfferSchema,
  type PairingOffer
} from './mobile-relay-pairing-offer'
import { normalizePairingBase64 } from './mobile-pairing-base64'
import {
  PAIRING_CODE_MAX_CHARACTERS,
  PAIRING_INPUT_MAX_CHARACTERS
} from './mobile-pairing-protocol-limits'
import { isPlainRecord } from '../../validation/plain-record'
import { isOrcaUrlProtocol, orcaUrlScheme } from '../../branding/apimes-machine-names'

export type PairingCodeParseFailureReason =
  | 'empty'
  | 'incomplete-code'
  | 'computer-code'
  | 'mobile-only'
  | 'expired-link'
  | 'unsupported-version'
  | 'incompatible-payload'
  | 'invalid-input'

export type ParsePairingCodeDetailedResult =
  | { ok: true; offer: PairingOffer }
  | { ok: false; reason: PairingCodeParseFailureReason }

/** `now`: the clock a host's own Relay invite was accepted by, when its local one is wrong. */
export function encodePairingOffer(offer: PairingOffer, now?: () => number): string {
  const schema = now ? createPairingOfferSchema(now) : PairingOfferSchema
  const json = JSON.stringify(schema.parse(offer))
  const base64url = Buffer.from(json, 'utf-8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')
  if (base64url.length > PAIRING_CODE_MAX_CHARACTERS) {
    throw new Error('Pairing offer exceeds safe size')
  }
  // Android camera intents and Expo Router retain custom-scheme query parameters more reliably than fragments.
  return `${orcaUrlScheme()}://pair?code=${base64url}`
}

export function decodePairingOffer(url: string): PairingOffer {
  if (url.length > PAIRING_INPUT_MAX_CHARACTERS) {
    throw new Error('Invalid pairing URL: pairing code exceeds safe size')
  }
  const code = extractPairingCodeFromUrl(url)
  if (!code) {
    throw new Error(
      `Invalid pairing URL: must start with ${orcaUrlScheme()}://pair and include a pairing code`
    )
  }
  return decodePairingBase64(code)
}

function extractPairingCodeFromUrl(url: string): string | null {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return null
  }
  // Exact pairing host prevents prefix matches such as orca://pairing from carrying runtime credentials.
  if (!isOrcaUrlProtocol(parsed.protocol) || parsed.hostname !== 'pair') {
    return null
  }
  if (parsed.pathname !== '' && parsed.pathname !== '/') {
    return null
  }
  const code = parsed.searchParams.get('code')
  if (code) {
    return code
  }
  return parsed.hash ? parsed.hash.slice(1) || null : null
}

/** Accepts a link, a browser link or a bare code, including one pasted with line breaks or other text. */
export function parsePairingCode(input: string): PairingOffer | null {
  const parsed = parsePairingCodeDetailed(input)
  return parsed.ok ? parsed.offer : null
}

export function parsePairingCodeDetailed(input: string): ParsePairingCodeDetailedResult {
  if (input.length > PAIRING_INPUT_MAX_CHARACTERS) {
    return { ok: false, reason: 'invalid-input' }
  }
  if (!input.trim()) {
    return { ok: false, reason: 'empty' }
  }
  const found = findPairingPayload(input)
  if (!found) {
    return {
      ok: false,
      reason: computerPairingCode(input)
        ? 'computer-code'
        : REVIEW_PHONE_CODE.test(input)
          ? 'mobile-only'
          : 'invalid-input'
    }
  }
  if (found.raw === undefined) {
    return { ok: false, reason: 'incomplete-code' }
  }
  const validated = PairingOfferSchema.safeParse(found.raw)
  if (validated.success) {
    return { ok: true, offer: validated.data }
  }
  return { ok: false, reason: classifyInvalidPairingPayload(found.raw) }
}

/** The code shown under "Share" on another computer: 32 random bytes that only APIMes can redeem. */
export function computerPairingCode(input: string): string | null {
  if (input.length > PAIRING_INPUT_MAX_CHARACTERS || findPairingPayload(input)) {
    return null
  }
  const text = input.replace(INVISIBLE_CHARACTERS, '')
  const joined = text.replace(/\s+/g, '')
  if (COMPUTER_CODE.test(joined)) {
    return joined
  }
  const codes = new Set(text.match(/[A-Za-z0-9_-]+/g)?.filter((word) => COMPUTER_CODE.test(word)))
  const [code] = codes
  return codes.size === 1 && code ? code : null
}

/** Whether the text is an access link or its bare code, even one that is cut off or for phones. */
export function isPairingLinkInput(input: string): boolean {
  return input.length <= PAIRING_INPUT_MAX_CHARACTERS && findPairingPayload(input) !== null
}

/** Only the code or link from pasted text, or null to paste the text as it is. */
export function pairingTextFromPaste(text: string): string | null {
  if (text.length > PAIRING_INPUT_MAX_CHARACTERS) {
    return null
  }
  const code = findPairingPayload(text)?.code
  return code ? `${orcaUrlScheme()}://pair?code=${code}` : computerPairingCode(text)
}

const INVISIBLE_CHARACTERS = /[\u200b-\u200d\u2060\ufeff]/g
const COMPUTER_CODE = /^[A-Za-z0-9_-]{43}$/
const REVIEW_PHONE_CODE = /\bAPM-[A-Z0-9]{4}-[A-Z0-9]{4}\b/i
// Bounds the work on a large paste; no real link wraps onto this many lines.
const MAX_WRAPPED_PARTS = 200

type FoundPairingPayload = { raw: unknown; code?: string }

/** `raw` is undefined when the text holds a pairing code that is cut off. */
function findPairingPayload(input: string): FoundPairingPayload | null {
  const text = input.replace(INVISIBLE_CHARACTERS, '')
  const linked = textAfterPairingLink(text) ?? textAfterPairingLink(browserLinkPayload(text))
  const start = linked ?? text.match(/(?<![A-Za-z0-9+/_-])eyJ[^]*/)?.[0]
  if (start === undefined) {
    const raw = decodePairingJson(text.replace(/\s+/g, ''))
    return isPlainRecord(raw) ? { raw, code: text.replace(/\s+/g, '') } : null
  }
  const parts = start.match(/^[A-Za-z0-9+/_=-]+(?:\s+[A-Za-z0-9+/_=-]+)*/)?.[0].split(/\s+/) ?? []
  let code = ''
  // A wrapped code and the words after it look alike, so stop at the first part that completes it.
  for (const part of parts.slice(0, MAX_WRAPPED_PARTS)) {
    code += part
    const raw = decodePairingJson(code)
    if (raw !== undefined) {
      return { raw, code }
    }
  }
  return { raw: undefined }
}

function textAfterPairingLink(text: string | null): string | null {
  const scheme = `${orcaUrlScheme()}://pair`
  const index = text?.toLowerCase().indexOf(scheme) ?? -1
  if (!text || index === -1) {
    return null
  }
  // The separator keeps a longer host such as `pairing` from matching.
  const match = text.slice(index + scheme.length).match(/^\/?(?:\?(?:[^#\s]*&)?code=|#)([^]*)/)
  return match?.[1]?.replace(/%2b/gi, '+').replace(/%2f/gi, '/').replace(/%3d/gi, '=') ?? null
}

/** The link inside `http://host/web-index.html#pairing=<encoded link>`. */
function browserLinkPayload(text: string): string | null {
  const encoded = text.match(/[#?&]pairing=([^]*)/)?.[1]
  return encoded?.replace(/%(?:3a|2f|3f|3d|2b)/gi, (escaped) => decodeURIComponent(escaped)) ?? null
}

function decodePairingJson(code: string): unknown {
  try {
    return JSON.parse(decodeBase64ToUtf8(normalizePairingBase64(code)))
  } catch {
    return undefined
  }
}

function classifyInvalidPairingPayload(raw: unknown): PairingCodeParseFailureReason {
  if (!isPlainRecord(raw)) {
    return 'invalid-input'
  }
  if (raw.scope === 'mobile') {
    return 'mobile-only'
  }
  if (typeof raw.v === 'number' && raw.v !== PAIRING_OFFER_VERSION) {
    return 'unsupported-version'
  }
  if (isPlainRecord(raw.relay)) {
    const inviteExpiresAt = raw.relay.inviteExpiresAt
    if (typeof inviteExpiresAt === 'number' && inviteExpiresAt <= Date.now()) {
      return 'expired-link'
    }
  }
  return 'incompatible-payload'
}

function decodeBase64ToUtf8(base64: string): string {
  return typeof Buffer === 'undefined'
    ? new TextDecoder().decode(
        Uint8Array.from(atob(base64), (character) => character.charCodeAt(0))
      )
    : Buffer.from(base64, 'base64').toString('utf-8')
}

function decodePairingBase64(base64url: string): PairingOffer {
  const base64 = normalizePairingBase64(base64url)
  return PairingOfferSchema.parse(JSON.parse(decodeBase64ToUtf8(base64)))
}
