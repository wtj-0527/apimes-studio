// Mes fork layer (docs/mes/FORK.md): the CLI's own copy keeps upstream's words ("Orca", `orca …`
// commands) so upstream merges stay clean; APIMes Studio rewrites them where they leave the
// process, the way the renderer rewrites translated copy (applyMesBrand).
import { applyMesBrand } from '../../shared/branding/mes-brand'
import { isMesForkActive } from '../../shared/branding/mes-fork-mode'
import { withCurrentSessionAddresses } from '../../shared/agent-session/identity/orca-session-address-prefix'

// Machine channels pass bytes through untouched: the MCP bridge and env handoff speak protocols to
// another process, and the tmux shim relays tmux's own output.
const PASSTHROUGH_COMMANDS: ReadonlySet<string> = new Set(['mcp', 'agent-teams-tmux'])

let installed = false

function brandStream(stream: NodeJS.WriteStream): void {
  const write = stream.write.bind(stream)
  // Only string chunks are copy; Buffers pass through. Same overloads as write itself.
  function brandedWrite(
    chunk: string | Uint8Array,
    encoding?: BufferEncoding | ((error?: Error | null) => void),
    callback?: (error?: Error | null) => void
  ): boolean {
    const text = typeof chunk === 'string' ? applyMesBrand(chunk) : chunk
    if (typeof encoding === 'function') {
      return write(text, encoding)
    }
    return encoding === undefined ? write(text, callback) : write(text, encoding, callback)
  }
  stream.write = brandedWrite
}

/** Rewrites upstream product and command names in everything the CLI prints (console.* included,
 *  which writes through these streams). */
export function installMesCliOutputBrand(argv: readonly string[]): void {
  if (installed || !isMesForkActive() || PASSTHROUGH_COMMANDS.has(argv[0] ?? '')) {
    return
  }
  installed = true
  brandStream(process.stdout)
  brandStream(process.stderr)
}

/** The arguments with legacy-spelled session addresses (`orca_session_id:<id>`, which agents may
 *  remember from before the rename) respelled APIMes Studio's. */
export function withCurrentSessionAddressArgs(argv: string[]): string[] {
  return argv.map(withCurrentSessionAddresses)
}
