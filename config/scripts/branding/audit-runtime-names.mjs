// Runtime literals cross the source boundary even when they never appear in translated text.
const machine =
  /\borca-(?:(?:daemon-)?runtime|provider-exec)(?:\.exe|\.libsqlite3\.dylib)?(?=['"`\s$])|\borca-(?:wsl-(?:exec-loop|exec\.XXXXXX|stdin-exec|delete|distro-holder)|ssh-stdin-exec|ssh-upgrade)\b|--[o]rcad-(?:args|native-preflight|profile-state-preflight|startup-preflight|smoke-load-check|structured-provider-load-check)|--[o]rca-internal-child|\borca-stdio-bridge\b|\borcad-main\b|\borcad-managed-serving(?![\w-])|\/tmp\/orca(?:d)?-[\w-]+|\.orca-(?:reauth|cow-probe)\b|(?<!\w)\.orcad-[\w.-]+|\/orcad-artifacts\/|\/orcad(?=\/|['"`\s])|\bORCAD?_[A-Z0-9_]+|\b[xX]-[Oo]rca-[\w-]+|\.git\/orca[\w.-]*|raw\.githubusercontent\.com\/stablyai\/orca\/main\//g

const permitted = new Map([
  // Entry names repeat their source folder; the CLI requires them at that path.
  ['config/electron-builder.config.cjs', ["'out/main/orcad/instance-lock/"]],
  ['resources/plugins/declarative/orca-test-hooks.mjs', ['runtime:"orca-runtime"']],
  ['resources/plugins/declarative/orca-testing.mjs', ['runtime:"orca-runtime"']],
  ['src/shared/branding/apimes-legacy-machine.ts', ["runtime: 'orca-runtime'"]],
  ['config/scripts/release/apimes/verify-windows-brand.ps1', ['\\bun-aot\\orca-runtime.exe']],
  ['native/windows-cli-launcher/verify.rs', ['bundle.join("orca-runtime.exe")']],
  [
    'src/main/plugins/workers/parent-process/apimes-plugin-cli.ts',
    [
      'env.ORCA_USER_DATA_PATH = profile',
      "const terminalKey = 'ORCA_TERMINAL_HANDLE'",
      "const chatKey = 'ORCA_AGENT_SESSION_ID'",
      "const workspaceKey = 'ORCA_WORKSPACE_ID'",
      "const worktreeKey = 'ORCA_WORKTREE_ID'",
      "const providerKey = 'ORCA_SHARED_TOOL_PROCESS_PROVIDER'",
      'const dir = env.ORCA_CLI_BIN_DIR',
      'ORCA_CLI_BIN_DIR: dir,',
      'ORCA_CLI_COMMAND: join(dir, pluginCliNames(process.platform)[0])',
      'env.ORCA_CLI_BIN_DIR = dir',
      'env.ORCA_BIN = join(dir',
      'env.ORCA_CLI_COMMAND = env.ORCA_BIN',
      'env.ORCA_APP_RESOURCES_PATH = resources'
    ]
  ],
  [
    'src/main/plugins/workers/child-runtime/apimes-plugin-exec.ts',
    [
      'const launcher = process.env.ORCA_CLI_COMMAND',
      'bindPluginFiles(profile, bots, launcher, process.env.ORCA_APP_RESOURCES_PATH)'
    ]
  ],
  [
    'src/main/codex/configuration/homes/codex-real-home-path.ts',
    ["const legacy = 'ORCA_CODEX_HOME'"]
  ],
  [
    'config/scripts/runtime-verification/desktop-transport/verify-agent-hook-stdin-lifecycle.mjs',
    ["request.headers['x-orca-agent-hook-token']"]
  ],
  [
    'src/main/agent-hooks/server/testing/server.test-fixtures.ts',
    ["'X-Orca-Agent-Hook-Token': env.APIMES_STUDIO_AGENT_HOOK_TOKEN"]
  ],
  ['src/main/orcad/main.ts', ["indexOf('--orcad-args', 3)"]],
  ['src/main/managed-server/install/orcad-remote-pid-marker.ts', ['*"/orcad --"*']],
  [
    'src/main/agent-hooks/tool-events/agent-tool-plugin-hooks.ts',
    ["AGENT_TOOL_DECISION_HEADER = 'x-orca-hook-decision'"]
  ],
  ['src/cli/slack/slack-action-files.ts', ["headers.get('x-orca-file-size')"]],
  [
    'src/shared/remote-runtime/relay/mobile-relay-phone-protocol.ts',
    ["'x-orca-e2ee-ready-forwarded'"]
  ],
  [
    'config/scripts/static-analysis/ratchets/runtime-lifecycle/check-main-sync-fs-ratchet.mjs',
    ['daemon/orcad loop']
  ],
  ['.github/workflows/e2e.yml', ['out/orcad']],
  ['.github/workflows/node-server-tests.yml', ['out/orcad/']],
  ['.github/workflows/win-orcad-serve-switch-e2e.yml', ['Electron/orcad serve switch']],

  ['src/shared/runtime/orcad-internal-child.ts', ["arg === '--orca-internal-child'"]],
  [
    'src/main/managed-server/install/orcad-ssh-auth-sock-command.ts',
    ['_old="/tmp/orca-ssh-$(id -u)"']
  ],
  [
    'src/main/managed-server/install/legacy-orcad-install-cleanup.ts',
    [
      "'.orcad-pid'",
      "'.orcad-process.json'",
      "'.orcad-activation-transaction'",
      "'.orcad-state-restore-stage'",
      "'.orcad-launch-ssh-session'"
    ]
  ],
  [
    'src/shared/agent-hook-listener/presence/tmux-client-attachment.ts',
    ["!match[2].startsWith('/tmp/orca-claude-agent-teams/')"]
  ]
])

export function runtimeNameFindings(file, source) {
  if (file === 'config/scripts/branding/audit-runtime-names.mjs') {
    return []
  }
  if (
    !/^(?:src|mobile\/(?:src|app)|native|resources|config|\.github\/workflows)\//.test(file) ||
    /\.(?:test|spec|test-fixture)\.|\/__fixtures__\//.test(file)
  ) {
    return []
  }
  if (!/\.(?:[cm]?[jt]sx?|rs|c|sh|cmd|yml|ps1)$|\/bin\/[^/]+$/.test(file)) {
    return []
  }
  const found = []
  machine.lastIndex = 0
  if (!machine.test(source)) {
    return found
  }
  machine.lastIndex = 0
  for (const [index, line] of source.split('\n').entries()) {
    if (/^\s*(?:\/\/|\* |\/\*|# )/.test(line)) {
      continue
    }
    for (const match of line.matchAll(machine)) {
      const name = match[0]
      const before = line.slice(0, match.index)
      if (name === 'orca-runtime' && /\bfrom ['"](?:\.\.\/)+(?:runtime\/)?$/.test(before)) {
        continue
      }
      if (name === '/orcad' && /(?:src\/main|\.\.|\.\/main|\.\.\/main)$/.test(before)) {
        continue
      }
      if (
        ['/orcad', 'orcad-managed-serving'].includes(name) &&
        /\b(?:from|import|require)\b/.test(before)
      ) {
        continue
      }
      if (
        file.startsWith('.github/workflows/') &&
        /(?:vars|secrets)\.$/.test(before) &&
        [
          'ORCA_UNIT_SELECTION_MODE',
          'ORCA_UNIT_FULL_SHARD_COUNT',
          'ORCA_UNIT_NO_PACKAGE_SHARD_COUNT',
          'ORCA_POSTHOG_WRITE_KEY',
          'ORCA_MOBILE_PAGE_SIGNING_KEYS',
          'ORCA_ORCAD_STANDALONE_BUN'
        ].includes(name)
      ) {
        continue
      }
      if (
        /(?:orcaFileName|orcaHeaderName|readHookHeader|readHookMetadataHeader)\([^)]*$/.test(before)
      ) {
        continue
      }
      if (/(?:application|text)\/$/.test(before) && name.startsWith('x-orca-')) {
        continue
      }
      if (
        ['x-orca-since', 'x-orca-enum-since'].includes(name) &&
        (file.startsWith('src/shared/plugins/') ||
          file ===
            'config/scripts/skills/bundle-generation/generate-plugin-authoring-skill-references.mjs' ||
          file === 'resources/plugins/declarative/orca-testing.mjs')
      ) {
        continue
      }
      if ((permitted.get(file) ?? []).some((s) => s.includes(name) && line.includes(s))) {
        continue
      }
      found.push([index + 1, name])
    }
  }
  return found
}

export function isWorkerMetadataProbe(file, node) {
  return (
    file === 'src/main/plugins/workers/child-runtime/apimes-plugin-files.ts' &&
    node.getText() === "join(home, 'Library', 'Application Support', 'orca')"
  )
}
