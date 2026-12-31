// Import first in test and build entry points: a shell inside Orca names the running app's profile, hook server and pane.
// Values a test or smoke sets for its own child are added later, so they survive. APIMES_STUDIO_BACKGROUND_LAUNCH must stay.
const LIVE_ORCA_PREFIXES = [
  'APIMES_STUDIO_AGENT_HOOK_',
  'APIMES_STUDIO_AGENT_LAUNCH',
  'APIMES_STUDIO_AGENT_SESSION_',
  'APIMES_STUDIO_AGENT_TEAMS_',
  'APIMES_STUDIO_RUNTIME_SOURCE_'
]
const LIVE_ORCA_VARIABLES = new Set([
  'APIMES_STUDIO_USER_DATA',
  'APIMES_STUDIO_USER_DATA_PATH',
  'APIMES_STUDIO_DEV_USER_DATA_PATH',
  'APIMES_STUDIO_APP_RESOURCES_PATH',
  'APIMES_STUDIO_CLI_COMMAND',
  'APIMES_STUDIO_CLI_BIN_DIR',
  'APIMES_STUDIO_ENVIRONMENT',
  'APIMES_STUDIO_PAIRING_CODE',
  'APIMES_STUDIO_REMOTE_PAIRING',
  'APIMES_STUDIO_BOT_TOOLS_TOKEN',
  'APIMES_STUDIO_MCP_TOKEN',
  'APIMES_STUDIO_STRUCTURED_SESSION',
  'APIMES_STUDIO_TERMINAL_HANDLE',
  'APIMES_STUDIO_AGENT_PANE',
  'APIMES_STUDIO_PANE_KEY',
  'APIMES_STUDIO_TAB_ID',
  'APIMES_STUDIO_WORKTREE_ID',
  'APIMES_STUDIO_WORKSPACE_ID',
  'APIMES_STUDIO_SHELL_READY_ROOT',
  'APIMES_STUDIO_ATTRIBUTION_SHIM_DIR',
  'APIMES_STUDIO_HISTFILE',
  'APIMES_STUDIO_CODEX_HOME',
  'APIMES_STUDIO_CLAUDE_CONFIG_DIR',
  'APIMES_STUDIO_CLAUDE_AGENT_VIEW_PLUGIN_DIR',
  'APIMES_STUDIO_CLAUDE_HOOK_PLUGIN_DIR',
  'APIMES_STUDIO_CLAUDE_PROFILE_POINTER',
  'APIMES_STUDIO_OPENCODE_CONFIG_DIR',
  'APIMES_STUDIO_MIMOCODE_CONFIG_DIR'
])
// Orca aims these at its own folder, but users set them too; drop only the ones inside it.
const SHARED_VARIABLES = [
  'CODEX_HOME',
  'OPENCODE_CONFIG_DIR',
  'MIMOCODE_CONFIG_DIR',
  'PI_CODING_AGENT_DIR',
  'CLAUDE_CODE_PLUGIN_DIRS',
  'HISTFILE'
]

const liveFolders = [
  process.env.APIMES_STUDIO_USER_DATA,
  process.env.APIMES_STUDIO_USER_DATA_PATH
].filter(Boolean)
for (const name of SHARED_VARIABLES) {
  if (liveFolders.some((folder) => process.env[name]?.includes(folder))) {
    delete process.env[name]
  }
}
for (const name of Object.keys(process.env)) {
  const key = name.toUpperCase()
  if (LIVE_ORCA_VARIABLES.has(key) || LIVE_ORCA_PREFIXES.some((prefix) => key.startsWith(prefix))) {
    delete process.env[name]
  }
}
