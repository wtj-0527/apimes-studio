export type AgentSessionFailureCopyValues = {
  /** Where the agent runs: "this computer", or the host's name. */
  host?: string
  installedVersion?: string
  minimumVersion?: string
  agent?: string
  targetAgent?: string
  plugin?: string
  command?: string
  loginCommand?: string
  slashCommand?: string
  detail?: string
  folder?: string
  /** The WSL distro a WSL host runs in, as its host record names it. */
  distro?: string
  /** A usage limit's name, from the `usageLimitWindow*` pieces. */
  window?: string
  /** When a usage limit resets, in the reader's clock. */
  when?: string
  option?: string
  limit?: string
  size?: string
  attempt?: string
  maxRetries?: string
  /** The MCP server the agent's own start rejection blamed (`failedMcpServer`). */
  server?: string
  /** A provider protocol method that got no answer, e.g. `thread/start`. */
  method?: string
  seconds?: string
  /** Attachment file names, already listed for the sentence. */
  names?: string
}
