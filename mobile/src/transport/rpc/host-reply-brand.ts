import { brandResultReasons } from '../../../../src/shared/branding/apimes-app-sentences'

/** Parses a host's reply; a computer on an earlier version still sends its reasons in the upstream name. */
export function parseHostReply(text: string): unknown {
  const reply: unknown = JSON.parse(text)
  return text.includes('Orca') ? brandResultReasons(reply) : reply
}
