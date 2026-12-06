// Mes fork layer (docs/mes/FORK.md): the CLI's own copy keeps upstream's words ("Orca", `orca …`
// commands) so upstream merges stay clean; APIMes Studio rewrites them where they leave the
// process, the way the renderer rewrites translated copy (applyMesBrand).
import { applyMesBrand } from '../../shared/branding/mes-brand'
import { isMesForkActive } from '../../shared/branding/mes-fork-mode'

// Machine channels pass bytes through untouched: the MCP bridge and env handoff speak protocols to
// another process, and the tmux shim relays tmux's own output.
const PASSTHROUGH_COMMANDS: ReadonlySet<string> = new Set(['mcp', 'agent-teams-tmux'])

let installed = false

function brandStream(stream: NodeJS.WriteStream): void {
  // A proxy keeps write's overloads and `this`; only string chunks are copy (Buffers pass through).
  stream.write = new Proxy(stream.write, {
    apply(write, self, args: unknown[]) {
      const [chunk, ...rest] = args
      return Reflect.apply(write, self, [
        typeof chunk === 'string' ? applyMesBrand(chunk) : chunk,
        ...rest
      ])
    }
  })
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
