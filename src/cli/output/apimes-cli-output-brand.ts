// APIMes fork layer (docs/apimes/FORK.md): the CLI's own copy keeps upstream's words ("Orca", `orca …`
// commands) so upstream merges stay clean; APIMes Studio rewrites them where they leave the
// process, the way the renderer rewrites translated copy (applyApimesBrand).
import { applyApimesBrand } from '../../shared/branding/apimes-brand'
import { isApimesForkActive } from '../../shared/branding/apimes-fork-mode'

// Machine channels pass bytes through untouched: the MCP bridge and env handoff speak protocols to
// another process, and the tmux shim relays tmux's own output.
const PASSTHROUGH_COMMANDS: ReadonlySet<string> = new Set(['mcp', 'agent-teams-tmux'])

let installed = false

// Plugin imports and generated paths are part of the public SDK.
export function pluginCopy(text: string): string {
  const sdk =
    /(https?:\/\/[^\s"\x27<>]+|git@[^\s"\x27<>]+|`orca`(?= and `orca\/testing`)|\.orca\/(?:types|shots)\b)/g
  return text
    .split(sdk)
    .map((part, index) => (index % 2 ? part : applyApimesBrand(part)))
    .join('')
}

function brandStream(stream: NodeJS.WriteStream, brand: (text: string) => string): void {
  const write = stream.write.bind(stream)
  // Only string chunks are copy; Buffers pass through. Same overloads as write itself.
  function brandedWrite(
    chunk: string | Uint8Array,
    encoding?: BufferEncoding | ((error?: Error | null) => void),
    callback?: (error?: Error | null) => void
  ): boolean {
    const text = typeof chunk === 'string' ? brand(chunk) : chunk
    if (typeof encoding === 'function') {
      return write(text, encoding)
    }
    return encoding === undefined ? write(text, callback) : write(text, encoding, callback)
  }
  stream.write = brandedWrite
}

/** Rewrites upstream product and command names in everything the CLI prints (console.* included,
 *  which writes through these streams). */
export function installApimesCliOutputBrand(argv: readonly string[]): void {
  if (installed || !isApimesForkActive() || PASSTHROUGH_COMMANDS.has(argv[0] ?? '')) {
    return
  }
  installed = true
  const brand = argv[0] === 'plugin' ? pluginCopy : applyApimesBrand
  brandStream(process.stdout, brand)
  brandStream(process.stderr, brand)
}
