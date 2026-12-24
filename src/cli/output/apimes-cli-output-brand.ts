// APIMes fork layer (docs/apimes/FORK.md): the CLI's own copy keeps upstream's words ("Orca", `orca …`
// commands) so upstream merges stay clean; APIMes Studio rewrites them where they leave the
// process, the way the renderer rewrites translated copy (applyApimesBrand).
import { pluginJson } from './apimes-plugin-protocol'
import { applyApimesBrand, applyApimesMachineNames } from '../../shared/branding/apimes-brand'
import { isApimesForkActive } from '../../shared/branding/apimes-fork-mode'

// Machine channels pass bytes through untouched: the MCP bridge and env handoff speak protocols to
// another process, and the tmux shim relays tmux's own output.
const PASSTHROUGH_COMMANDS: ReadonlySet<string> = new Set(['mcp', 'agent-teams-tmux'])

let installed = false

// A failed command's envelope ("ok": false) is the CLI's own copy; results are data.
function brandJsonOutput(text: string): string {
  return /"ok":\s*false/.test(text) ? applyApimesBrand(text) : applyApimesMachineNames(text)
}

function brandStream(stream: NodeJS.WriteStream, rewrite: (text: string) => string): void {
  const write = stream.write.bind(stream)
  // Only string chunks are copy; Buffers pass through. Same overloads as write itself.
  function brandedWrite(
    chunk: string | Uint8Array,
    encoding?: BufferEncoding | ((error?: Error | null) => void),
    callback?: (error?: Error | null) => void
  ): boolean {
    const text = typeof chunk === 'string' ? rewrite(chunk) : chunk
    if (typeof encoding === 'function') {
      return write(text, encoding)
    }
    return encoding === undefined ? write(text, callback) : write(text, encoding, callback)
  }
  stream.write = brandedWrite
}

/** Rewrites upstream product and command names in everything the CLI prints (console.* included,
 *  which writes through these streams); verbatim() text, and the product name in --json, stay as written. */
export function installApimesCliOutputBrand(argv: readonly string[], plugin = false): void {
  if (installed || !isApimesForkActive() || PASSTHROUGH_COMMANDS.has(argv[0] ?? '')) {
    return
  }
  installed = true
  if (plugin) {
    if (argv.includes('--json')) {
      brandStream(process.stdout, pluginJson)
    }
    return
  }
  // --json is data people and bots wrote: only commands and paths follow the app's names there.
  brandStream(process.stdout, argv.includes('--json') ? brandJsonOutput : applyApimesBrand)
  brandStream(process.stderr, applyApimesBrand)
}
