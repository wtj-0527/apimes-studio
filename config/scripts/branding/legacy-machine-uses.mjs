import ts from 'typescript-api'
import { legacyMachine } from '../../../src/shared/branding/apimes-legacy-machine.ts'

// Each exception names the enclosing declaration, legacy field and calls that consume it.
// A new destination (including an extra write around an allowed read) needs explicit review.
const legacySites = new Set([
  'src/main/codex/configuration/homes/codex-real-home-path.ts legacy codexHome',
  'src/main/daemon/endpoint/identity/daemon-pid-identity.ts isRustTerminalHostExecutable terminalCrate',
  'src/main/daemon/sessions/session-wsl-shell-exit-marker.ts observe exit',
  'src/main/daemon/sessions/session-wsl-shell-exit-marker.ts observe exit startsWith',
  'src/cli/plugins/authoring/plugin-folder-validation.ts found manifest map find',
  'src/cli/plugins/authoring/plugin-test-runner.ts SKIPPED_DIRS home Set',
  'src/cli/plugins/authoring/plugin-test-runner.ts pluginVitestConfig home',
  'src/cli/plugins/authoring/plugin-type-files.ts dir home join',
  'src/cli/plugins/authoring/plugin-type-files.ts pluginFolderWantsTypes home includes',
  'src/cli/plugins/authoring/plugin-type-files.ts pluginFolderWantsTypes home some',
  'src/cli/plugins/authoring/plugin-type-files.ts writePluginTypeFiles home',
  'src/cli/plugins/authoring/plugin-type-files.ts writePluginTypeFiles home includes',
  'src/cli/plugins/plugin-install.ts localFolder manifest some',
  'src/cli/plugins/view/plugin-shot-default-dir.ts enclosingPluginFolder manifest join exists',
  'src/main/bots/profile-state-root.ts standardProfiles dev join map',
  'src/main/bots/profile-state-root.ts standardProfiles dev orcaFileName join map',
  'src/main/cli/appimage/appimage-stable-launcher.ts LAUNCHER_MARKER launcher orcaFileName',
  'src/main/cli/appimage/appimage-stable-launcher.ts isOwnedLauncher launcher',
  'src/main/cli/launchers/linux-bare-orca-dispatcher.ts DISPATCHER_MARKER dispatcher orcaMarkerText',
  'src/main/cli/launchers/linux-bare-orca-dispatcher.ts buildBareOrcaDispatcherScript dispatcher quotePosixShellDoubleQuotedApostrophe join',
  'src/main/cli/launchers/linux-bare-orca-dispatcher.ts dispatcherPath slug join',
  'src/main/cli/launchers/linux-bare-orca-dispatcher.ts isOwnedDispatcher dispatcher includes',
  'src/main/cli/wsl/wsl-cli-installer.ts LEGACY_WSL_COMMAND_NAME slug',
  'src/main/cli/wsl/wsl-cli-installer.ts bridgeManaged bridge includes',
  'src/main/cli/wsl/wsl-cli-installer.ts isBridgeConflict bridge includes',
  'src/main/cli/wsl/wsl-cli-installer.ts legacyManaged wsl includes',
  'src/main/cli/wsl/wsl-cli-installer.ts managed wsl includes',
  'src/main/cli/wsl/wsl-cli-registration-command.ts LEGACY_WSL_COMMAND_NAME slug',
  'src/main/cli/wsl/wsl-cli-scripts.ts BRIDGE_MANAGED_MARKER bridge orcaMarkerText',
  'src/main/cli/wsl/wsl-cli-scripts.ts MANAGED_MARKER wsl orcaMarkerText',
  'src/main/cli/wsl/wsl-cli-scripts.ts old bridge',
  'src/main/cli/wsl/wsl-cli-scripts.ts old wsl',
  'src/main/codex/history/shared-store/codex-account-history-cleanup-stamp.ts HISTORY_CLEANUP_STAMP cleanup orcaFileName',
  'src/main/codex/history/shared-store/codex-account-history-cleanup-stamp.ts parsed cleanup join readFile catch parse',
  'src/main/codex/history/shared-store/codex-account-history-fastpath.ts isSharedDirectoryName home startsWith',
  'src/main/codex/history/shared-store/codex-account-history-settled-conflicts.ts SETTLED_CONFLICTS_FILE conflicts orcaFileName',
  'src/main/codex/history/shared-store/codex-account-history-settled-conflicts.ts forgetSettledConflicts conflicts Set',
  'src/main/codex/history/shared-store/codex-account-history-settled-conflicts.ts previous conflicts join',
  'src/main/codex/history/shared-store/codex-account-history-wsl-entry.ts oldDir slug join',
  'src/main/daemon/process-scopes/app-provider-owner-scope.ts previous terminalSlice',
  'src/main/daemon/sessions/session-wsl-shell-exit-marker.ts prefix exit',
  'src/main/git/worktrees/creation/worktree-preparation-lock.ts raw checkoutIdentity join toHostFilesystemPath readFile catch',
  'src/main/native-chat/checkpoints/git-checkpoint-commit-metadata.ts parseCheckpointLfsFilters filters',
  'src/main/native-chat/checkpoints/git-checkpoint-commit-metadata.ts parseCheckpointLfsFilters subject startsWith',
  'src/main/orcad/browser-providers/orcad-browser-install-park.ts lockPaths display join Set',
  'src/main/orcad/serve-startup/orcad-cli-launcher.ts APIMES_DAEMON_WINDOWS_CLI_LAUNCHER_CONFIG_FILENAME windowsLauncher',
  'src/main/orcad/serve-startup/orcad-cli-launcher.ts names slug Set',
  'src/main/orcad/serve-startup/orcad-cli-launcher.ts path windowsCli cliCommandName join',
  'src/main/orcad/serve-startup/orcad-cli-launcher.ts prepareOrcadCliLauncher linuxCli add',
  'src/main/orcad/serve-startup/orcad-cli-launcher.ts prepareWindowsLauncher windowsCli join Set',
  'src/main/orcad/serve-startup/orcad-cli-launcher.ts removeRetiredLaunchers windowsCli cliCommandName some filter map all',
  'src/main/orcad/serve-startup/orcad-cli-launcher.ts removeRetiredLaunchers windowsCli some filter map all',
  'src/main/plugins/artifacts/plugin-declarative-content-integrity.ts bound manifest',
  'src/main/plugins/catalog/plugin-catalog-monorepo-images.ts manifestBytes manifest readBlob catch catch',
  'src/main/plugins/installation/plugin-install.ts installPluginFromLocalPath manifest some serializePluginMutation',
  'src/main/ports/darwin-port-scan-lock.ts first port openLock',
  'src/main/ports/darwin-port-scan-lock.ts openDarwinPortScanLock port',
  'src/main/pty/rust-pty-host/rust-pty-binary-path.ts devCandidates terminalCrate join',
  'src/main/pty/rust-pty-host/rust-pty-binary-path.ts devCandidates terminalCrate join map',
  'src/main/pty/shell-startup/shell-ready-marker-scanner.ts scanForShellReadyBoundary ready',
  'src/main/pty/shell-startup/shell-ready-marker-scanner.ts scanForShellReadyBoundary ready startsWith',
  'src/main/pty/shell-startup/shell-startup-identity-scanner.ts prefixes start',
  'src/main/runtime/bun-aot-runtime-download.ts bunAotRuntimeDownloadUrl runtime',
  'src/main/runtime/bun-aot-runtime-paths.ts bunAotRuntimeBundledPath runtime orcaFileName join',
  'src/main/runtime/bun-aot-runtime-paths.ts bunAotRuntimeInstallPath runtime orcaFileName join',
  'src/main/runtime/bun-aot-runtime-paths.ts legacyRuntimePath runtime join',
  'src/main/runtime/terminal/agent-teams/claude-agent-teams-tmux-dispatcher.ts session slug includes',
  'src/main/ssh/connection/ssh-system-ssh-probe.ts isGitHubRestrictedShellProbeSuccess ssh',
  'src/main/ssh/connection/ssh-system-ssh-probe.ts onClose ssh includes settle',
  'src/shared/branding/apimes-dev-profile.ts current dev orcaFileName join',
  'src/shared/branding/apimes-dev-profile.ts previous dev join',
  'src/shared/plugins/installation/plugin-file-validation.ts validatePluginFile manifest',
  'src/shared/plugins/manifest/plugin-manifest-path.ts pluginManifestPaths manifest join',
  'src/shared/plugins/manifest/plugin-manifest-path.ts pluginManifestPaths manifest orcaFileName join',
  'src/shared/plugins/manifest/plugin-manifest.ts PLUGIN_MANIFEST_FILENAME manifest orcaFileName',
  'src/shared/remote-runtime/serve-supervisor/serve-bundle-coordination.ts alternate slug join'
])

function legacySite(file, node) {
  const calls = []
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (ts.isCallExpression(parent) || ts.isNewExpression(parent)) {
      const callee = parent.expression
      calls.push(ts.isPropertyAccessExpression(callee) ? callee.name.text : callee.getText())
    }
    if (ts.isVariableDeclaration(parent) || (ts.isFunctionLike(parent) && parent.name)) {
      return [file, parent.name.getText(), node.name.text, ...calls].join(' ')
    }
  }
  return ''
}

export function legacyConstant(file, node) {
  if (!ts.isPropertyAssignment(node.parent) || !ts.isObjectLiteralExpression(node.parent.parent)) {
    return false
  }
  const container = node.parent.parent.parent
  if (file === 'src/shared/branding/apimes-legacy-machine.ts') {
    return ts.isAsExpression(container) && container.parent.name?.getText() === 'legacyMachine'
  }
  // The generated test bundles inline the object. CI also verifies their bytes against the audited sources.
  return (
    /^resources\/plugins\/declarative\/orca-test(?:ing|-hooks)\.mjs$/.test(file) &&
    ts.isVariableDeclaration(container) &&
    legacyMachine[node.parent.name.getText()] === node.text
  )
}

export function allowedLegacyReference(file, node) {
  const parent = node.parent
  if (ts.isImportSpecifier(parent)) {
    return !parent.propertyName
  }
  if (ts.isVariableDeclaration(parent) && parent.name === node) {
    return file === 'src/shared/branding/apimes-legacy-machine.ts'
  }
  return (
    ts.isPropertyAccessExpression(parent) &&
    parent.expression === node &&
    legacySites.has(legacySite(file, parent))
  )
}
