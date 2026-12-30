import type { BotOwnTool } from '../../bot-tools'

/** notion → Notion, globex-metrics → Globex metrics. */
export function botToolTitle(name: string): string {
  const words = name.replace(/[-_]+/g, ' ').trim()
  return words ? `${words[0]!.toUpperCase()}${words.slice(1)}` : name
}

/** A URL server: one with saved values or Orca's own sign-in isn't `remote`, but still has an address. */
export function isBotUrlTool(tool: Pick<BotOwnTool, 'detail' | 'remote'>): boolean {
  return tool.remote || /^https?:\/\//i.test(tool.detail)
}

/** A row's short line: a remote server's host, or the package or program a command runs. */
export function botToolSubtitle(tool: Pick<BotOwnTool, 'detail' | 'remote'>): string {
  if (isBotUrlTool(tool)) {
    try {
      return new URL(tool.detail).host
    } catch {
      return tool.detail
    }
  }
  const [program = '', ...args] = tool.detail.split(/\s+/)
  const runs = args.find((arg) => !arg.startsWith('-')) ?? program
  const base = runs.split(/[\\/]/).filter(Boolean)
  // A script names its folder: node ~/tools/metrics-mcp/index.js → metrics-mcp.
  const last = base.at(-1) ?? runs
  return /^index\.[cm]?[jt]s$/.test(last) && base.length > 1
    ? base.at(-2)!
    : last.replace(/@[^@/]*$/, '')
}

/** The platform's words for botToolsLine. */
export type BotToolsLineWords = {
  none: string
  /** "{{count}} from {{agent}}": the bot has only its owner's own tools. */
  from: (count: number) => string
  /** "{{count}} more from {{agent}}", after the bot's own tools. */
  more: (count: number) => string
  list: (names: readonly string[]) => string
  /** "Your MCP servers": the bot takes the host's servers and has no other tools. */
  hostMcp: string
  /** "Your MCP servers, {{rest}}", before the bot's other tools. */
  hostMcpAndMore: (rest: string) => string
}

/** "None", "7", "Global MCP on" or "7 · Global MCP on": the tools as a settings row counts them. */
export function botToolsCountLine(
  tools: { own: readonly unknown[]; inherited: readonly unknown[]; hostMcpServers?: boolean },
  words: { none: string; hostMcpOn: string }
): string {
  const count = tools.own.length + tools.inherited.length
  if (!tools.hostMcpServers) {
    return count > 0 ? String(count) : words.none
  }
  return count > 0 ? `${count} · ${words.hostMcpOn}` : words.hostMcpOn
}

/** "Your MCP servers, Sentry, Playwright · 6 more from Claude Code"; null until the tools are read. */
export function botToolsLine(
  tools: {
    own: readonly Pick<BotOwnTool, 'name'>[]
    inherited: readonly unknown[]
    hostMcpServers?: boolean
  } | null,
  words: BotToolsLineWords
): string | null {
  if (!tools) {
    return null
  }
  const own = tools.own.map((tool) => botToolTitle(tool.name))
  const inherited = tools.inherited.length
  if (own.length === 0 && inherited === 0) {
    return tools.hostMcpServers ? words.hostMcp : words.none
  }
  const rest =
    own.length === 0
      ? words.from(inherited)
      : inherited > 0
        ? `${words.list(own)} · ${words.more(inherited)}`
        : words.list(own)
  return tools.hostMcpServers ? words.hostMcpAndMore(rest) : rest
}
