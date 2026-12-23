import {
  APIMES_DAEMON_BUILD_TARGET_FILENAME,
  APIMES_DAEMON_LAUNCHER_FILENAME,
  APIMES_DAEMON_SERVER_ENTRY_FILENAME,
  APIMES_DAEMON_NODE_RUNTIME_DIR_PREFIX,
  APIMES_DAEMON_NODE_RUNTIME_MARKER_FILENAME,
  APIMES_DAEMON_NODE_RUNTIME_POSIX_EXECUTABLE,
  APIMES_DAEMON_RUNTIMES_DIRNAME,
  orcadBunRuntimeFilename
} from '../../../shared/remote-runtime/orcad-distribution/orcad-artifacts'
import { APIMES_DAEMON_STANDALONE_POSIX_EXECUTABLE } from '../../../shared/remote-runtime/orcad-distribution/orcad-standalone-executable'
import { assertPosixOrcadHost } from './orcad-remote-host-support'
import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import { joinRemotePath, type RemoteHostPlatform } from '../../ssh/remote-host/ssh-remote-platform'

// Assign the long slot path once to reduce command size on the wire.
function assignOrcadSlot(directory: string): string {
  return `apimes_studio_slot=${quotePosixShell(directory.replace(/\/+$/, ''))}; `
}

// Rollback must still accept legacy single-entry slots; standalone binaries need no script entry.
export function selectOrcadSlotEntryCommand(host: RemoteHostPlatform, directory: string): string {
  assertPosixOrcadHost(host)
  const standalone = `"$apimes_studio_slot"/${quotePosixShell(APIMES_DAEMON_STANDALONE_POSIX_EXECUTABLE)}`
  const server = `"$apimes_studio_slot"/${quotePosixShell(APIMES_DAEMON_SERVER_ENTRY_FILENAME)}`
  const launcher = `"$apimes_studio_slot"/${quotePosixShell(APIMES_DAEMON_LAUNCHER_FILENAME)}`
  return (
    `${assignOrcadSlot(directory)}` +
    `if [ -x ${standalone} ]; then apimes_studio_entry=; ` +
    `elif [ -f ${server} ]; then apimes_studio_entry=${server}; else apimes_studio_entry=${launcher}; fi`
  )
}

/** Set $apimes_studio_runtime or exit 78; callers decide what an absent marker means. */
export function orcadNodeSlotRuntimeCommand(
  host: RemoteHostPlatform,
  directory: string,
  dirVar?: string
): string {
  assertPosixOrcadHost(host)
  const slotVar = dirVar ?? 'apimes_studio_slot'
  const nodeMarker = `"$${slotVar}"/${quotePosixShell(APIMES_DAEMON_NODE_RUNTIME_MARKER_FILENAME)}`
  const nodeRuntimePrefix = `"\${${slotVar}%/*}"/${quotePosixShell(
    `${APIMES_DAEMON_RUNTIMES_DIRNAME}/${APIMES_DAEMON_NODE_RUNTIME_DIR_PREFIX}`
  )}`
  const nodeExecutable = quotePosixShell(`/${APIMES_DAEMON_NODE_RUNTIME_POSIX_EXECUTABLE}`)
  return (
    `${dirVar ? '' : assignOrcadSlot(directory)}apimes_studio_node_sha=$(cat ${nodeMarker}) || exit 78; ` +
    // The digest becomes a path segment; reject non-SHA256 values.
    // Leading ( keeps the case pattern parseable inside command substitution.
    'case "$apimes_studio_node_sha" in ("" | *[!0-9a-f]*) exit 78;; esac; ' +
    '[ "${#apimes_studio_node_sha}" -eq 64 ] || exit 78; ' +
    `apimes_studio_runtime=${nodeRuntimePrefix}"$apimes_studio_node_sha"${nodeExecutable}; ` +
    '[ -x "$apimes_studio_runtime" ] || exit 78; '
  )
}

/** Keeps address space small under RLIMIT_AS: undici's WASM memory otherwise reserves 4-9 GiB (#37538).
 * Caps any WASM memory in orcad at 64 MiB. Pinned Node only: older host Node rejects the flag. */
const APIMES_DAEMON_PINNED_NODE_FLAGS = '--disable-wasm-trap-handler --wasm-max-mem-pages=1024'

/** Also sets $apimes_studio_runtime_flags. Legacy host Node fallback must never hide an incomplete Node or Bun slot. */
export function selectOrcadSlotRuntimeCommand(
  host: RemoteHostPlatform,
  directory: string,
  legacyNodePath: string,
  options: { dirVar?: string } = {}
): string {
  assertPosixOrcadHost(host)
  const inDir = (name: string): string =>
    options.dirVar
      ? `"$${options.dirVar}"/${quotePosixShell(name)}`
      : quotePosixShell(joinRemotePath(host, directory, name))
  const standalone = inDir(APIMES_DAEMON_STANDALONE_POSIX_EXECUTABLE)
  const nodeMarker = inDir(APIMES_DAEMON_NODE_RUNTIME_MARKER_FILENAME)
  const runtime = inDir(orcadBunRuntimeFilename(host.os))
  const target = inDir(APIMES_DAEMON_BUILD_TARGET_FILENAME)
  return (
    // One compound command: launch chains it with && after cd.
    `if [ -x ${standalone} ]; then apimes_studio_runtime=${standalone}; apimes_studio_runtime_flags=; ` +
    `elif [ -e ${nodeMarker} ]; then ${orcadNodeSlotRuntimeCommand(host, directory, options.dirVar)}` +
    `apimes_studio_runtime_flags=${quotePosixShell(APIMES_DAEMON_PINNED_NODE_FLAGS)}; ` +
    `elif [ -e ${target} ] || [ -e ${runtime} ]; then ` +
    `[ -x ${runtime} ] || exit 78; apimes_studio_runtime=${runtime}; apimes_studio_runtime_flags=; ` +
    `else apimes_studio_runtime=${quotePosixShell(legacyNodePath)}; apimes_studio_runtime_flags=; fi`
  )
}
