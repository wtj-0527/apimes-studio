import { CONNECTOR_LIMITS, type ConnectorHelloRequest } from '@apimes-cloud/connector-contract'

// `/<slug> handle request` or `/<slug>: request`, as before; or `@<mention> [bot name] request` at the
// start of a line that isn't quoted or in a code block.
export type CommentRequest =
  | { via: 'slash'; handle: string | undefined; prompt: string }
  | { via: 'mention'; before: string; rest: string }
export type Bot = NonNullable<ConnectorHelloRequest['bots']>[number]

// Anything Orca or this app wrote carries it (github-issues.ts `marker`), so its own words never ask.
export const OWN_MARK = '<!-- apimes'
const NAME_END = /[\s,，:：.。!！?？、]/
const norm = (text: string) => text.normalize('NFKC').toLowerCase()
/** How much of `text`'s start is `key` (normalized), ending at a word break; 0 when it isn't. */
function prefixOf(text: string, key: string): number {
  const want = norm(key)
  if (!want) {
    return 0
  }
  for (let n = 1; n <= Math.min(text.length, want.length * 2); n++) {
    if (norm(text.slice(0, n)) === want && (n === text.length || NAME_END.test(text[n] ?? ''))) {
      return n
    }
  }
  return 0
}

export function parseCommand(
  body: string,
  command: string,
  mentionName?: string
): CommentRequest | undefined {
  if (body.length > CONNECTOR_LIMITS.maxTriggerTextLength || body.includes(OWN_MARK)) {
    return
  }
  if (body.startsWith(command)) {
    const match = /^(?: ([a-z0-9]+(?:-[a-z0-9]+)*)|:) ([\s\S]+)$/.exec(
      body.slice(command.length)
    )
    const prompt = match?.[2]?.trim()
    return prompt ? { via: 'slash', handle: match?.[1], prompt } : undefined
  }
  const mention = mentionName?.toLowerCase()
  if (!mention) {
    return
  }
  const lines = body.split('\n')
  let fenced = false
  for (const [i, line] of lines.entries()) {
    const text = line.trimStart()
    if (/^(```|~~~)/.test(text)) {
      fenced = !fenced
      continue
    }
    if (fenced || text.startsWith('>')) {
      continue
    }
    const match = /^@([A-Za-z0-9-]+)(?=$|[\s,，:：.。!！?？])[,，:：]?/.exec(text)
    if (match?.[1]?.toLowerCase() === mention) {
      const before = lines.slice(0, i).join('\n')
      const rest = [text.slice(match[0].length), ...lines.slice(i + 1)].join('\n')
      return before.trim() || rest.trim() ? { via: 'mention', before, rest } : undefined
    }
  }
  return undefined
}
/** Who the request names, among the bots that may take it, and what it asks. */
export function resolveRequest(ask: CommentRequest, bots: Bot[]) {
  if (ask.via === 'slash') {
    const { handle } = ask
    return {
      prompt: ask.prompt,
      named: handle ? (bot: Bot) => bot.handle === handle : null
    }
  }
  const text = ask.rest.replace(/^\s+/, '')
  let best = { length: 0, key: '' }
  for (const bot of bots) {
    for (const key of [bot.name, bot.handle ?? '']) {
      const length = prefixOf(text, key)
      if (length > best.length) {
        best = { length, key: norm(key) }
      }
    }
  }
  const rest = best.length ? text.slice(best.length).replace(/^[\s,，:：、]+/, '') : text
  return {
    prompt: [ask.before, rest].join('\n').trim(),
    named: best.length
      ? (bot: Bot) => norm(bot.name) === best.key || norm(bot.handle ?? '') === best.key
      : null
  }
}
