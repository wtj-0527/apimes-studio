/** Standalone Bun slot manifest helpers (zero Node.js, node-pty, or @parcel/watcher).
 * Keep erasable-only TypeScript with zero relative imports so Node build scripts can load via type stripping. */

/** Native executable binaries across POSIX and Windows (`.exe`) for format/arch verification. */
export function isOrcadNativeBinaryArtifact(filename: string): boolean {
  return /(?:^|\/)(?:(?:apimes-studiod|rg|spawn-helper|apimes-studio-provider-exec|apimes-studio-process-query|journal-file-lock|apimes-studio-terminal-host|apimes-studio-sidecar|apimes-studio-worktree-cow-clone)|(?:apimes-studiod|rg|orca|apimes-studio-terminal-host|apimes-studio-sidecar|journal-file-lock)\.exe)$/.test(
    filename
  )
}

const STANDALONE_COMMON_FILES: readonly string[] = [
  'out/cli/index.js',
  'out/package.json',
  'parcel-watcher-process-entry.js',
  'daemon-entry.js',
  'runtime-environment-store-worker-entry.js',
  'profile-state-writer-worker-entry.js',
  'profile-state-backup-worker-entry.js',
  'command-path-directory-worker-entry.js',
  'foreign-sqlite-reader-entry.js',
  'journal-sql-worker-entry.js',
  'journal-sql-reader-entry.js',
  'agent-identity-worker-entry.js',
  'bots-db-worker-entry.js',
  'codex-project-trust-worker-entry.js',
  'codex-history-disk-usage-worker-entry.js',
  'codex-account-copies-worker-entry.js',
  'github-cache-writer-worker-entry.js',
  'codex-rollout-history-references-worker-entry.js',
  'orchestration-reader-entry.js',
  'page-metadata-worker-entry.js',
  'port-scan-command-worker-entry.js',
  'session-scanner-service-entry.js',
  'wsl-transcript-fs-process-entry.js',
  'session-search-worker-entry.js',
  'worker-thread-child-process-entry.js',
  'speech-migration-worker-entry.js',
  'claude-profile-setup-worker-entry.js',
  'claude-conversation-fork-worker-entry.js',
  'usage-scan-worker-entry.js',
  'workspace-space-scan-worker-entry.js',
  'stt-worker.js',
  'google-pdf-text-worker-entry.js',
  'browser-cookie-source-sites-worker-entry.js',
  'computer-sidecar.js',
  'computer-use-linux/runtime.py',
  'computer-use-windows/runtime.ps1',
  'node_modules/emojibase-data/en/shortcodes/emojibase.json',
  'ripgrep/licenses/JEMALLOC-COPYING',
  'ripgrep/licenses/LICENSE-MIT',
  'ripgrep/licenses/LLVM-LIBUNWIND-LICENSE.TXT',
  'ripgrep/licenses/MUSL-COPYRIGHT',
  'ripgrep/licenses/PCRE2-LICENCE.md',
  'ripgrep/licenses/README.md',
  'ripgrep/licenses/RUST-CRATE-NOTICES.txt',
  'ripgrep/licenses/SLJIT-LICENSE',
  'ripgrep/licenses/UNLICENSE',
  'native-chat-visuals/.claude-plugin/plugin.json',
  'native-chat-visuals/skills/apimes-studio-chat-visuals/SKILL.md',
  'resources/plugins/declarative/apimes-studio-components-data.d.ts',
  'resources/plugins/declarative/apimes-studio-components-layout.d.ts',
  'resources/plugins/declarative/apimes-studio-components.d.ts',
  'resources/plugins/declarative/apimes-studio-runtime.mjs',
  'resources/plugins/declarative/apimes-studio-test-hooks.mjs',
  'resources/plugins/declarative/apimes-studio-test-register.mjs',
  'resources/plugins/declarative/apimes-studio-testing.mjs',
  'resources/plugins/declarative/apimes-studio.d.ts',
  'resources/plugins/types/apimes-studio-frame.d.ts',
  'resources/plugins/types/apimes-studio-host.d.ts',
  'resources/plugins/types/apimes-studio-services.d.ts',
  'resources/plugins/types/apimes-studio-testing.d.ts',
  'resources/plugins/types/apimes-studio-worker.d.ts',
  'out/mobile-web/manifest.json'
]

function isWindowsTarget(target: string): boolean {
  return target === 'win32' || target.startsWith('win32-')
}

function ripgrepArtifactForTarget(target: string): string {
  const [os, arch] = target.split('-')
  const platform = `${os}-${arch}`
  return isWindowsTarget(target) ? `ripgrep/${platform}/rg.exe` : `ripgrep/${platform}/rg`
}

/** Target-specific binaries in a standalone Bun slot (no Node.js, node-pty, or @parcel/watcher). */
export function orcadStandaloneTargetNativeArtifacts(target: string): string[] {
  const exe = isWindowsTarget(target) ? '.exe' : ''
  const files = [
    `apimes-studiod${exe}`,
    `bin/apimes-studio-terminal-host${exe}`,
    `bin/apimes-studio-sidecar${exe}`,
    `bin/journal-file-lock${exe}`,
    ripgrepArtifactForTarget(target)
  ]
  if (isWindowsTarget(target)) {
    files.push(
      'windows-process-tree.node',
      'windows-security.node',
      'windows-registry.node',
      'bin/apimes.exe',
      'bin/conpty/conpty.dll',
      'bin/conpty/OpenConsole.exe'
    )
  } else {
    files.push('bin/apimes-studio-provider-exec')
    if (target.startsWith('linux-') && target.endsWith('-glibc')) {
      files.push('bin/apimes-studio-worktree-cow-clone')
    }
    if (target.startsWith('darwin-')) {
      files.push('bin/apimes-studio-process-query', 'orcad.libsqlite3.dylib')
    }
  }
  return files
}

const STANDALONE_MOBILE_WEB_MANIFEST = 'out/mobile-web/manifest.json'

/** Standalone Bun slot files in hash order for `<os>-<arch>[-<libc>]`. Pass `null` when mobile-web is absent. */
export function orcadStandaloneArtifactFilenames(
  target: string,
  mobileWebAssets: readonly string[] | null
): string[] {
  const commonFiles =
    mobileWebAssets === null
      ? STANDALONE_COMMON_FILES.filter((file) => file !== STANDALONE_MOBILE_WEB_MANIFEST)
      : STANDALONE_COMMON_FILES
  return [
    ...commonFiles,
    '.server-target',
    '.build-hash',
    '.aot',
    ...orcadStandaloneTargetNativeArtifacts(target),
    ...(mobileWebAssets ?? [])
  ]
}

/** Files shared by every standalone Bun template target; the rest live under `targets/<target>/`. */
export function orcadStandaloneTemplateCommonFilenames(
  mobileWebAssets: readonly string[]
): string[] {
  return [...STANDALONE_COMMON_FILES, ...mobileWebAssets]
}

/** Files stored under a standalone Bun template's `targets/<target>/`. */
export function orcadStandaloneTemplateTargetFilenames(target: string): string[] {
  return ['.server-target', '.build-hash', '.aot', ...orcadStandaloneTargetNativeArtifacts(target)]
}
