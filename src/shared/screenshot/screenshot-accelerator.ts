import { parseKeybinding } from '../keybindings/parser'

const ELECTRON_KEYS: Readonly<Record<string, string>> = {
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  Enter: 'Return',
  BracketLeft: '[',
  BracketRight: ']',
  Minus: '-',
  Equal: '=',
  Comma: ',',
  Period: '.',
  Slash: '/',
  Backslash: '\\',
  Semicolon: ';',
  Quote: "'",
  Backquote: '`',
  NumpadAdd: 'numadd',
  NumpadSubtract: 'numsub'
}
const SAME_NAME_KEY =
  /^([A-Z0-9]|F([1-9]|1\d|2[0-4])|Plus|Space|Tab|Escape|Home|End|PageUp|PageDown|Insert|Delete|Backspace)$/

/** The system-wide form of a saved binding; null when the OS can't watch for it (double-tap, accented letters). */
export function screenshotAccelerator(binding: string, platform: NodeJS.Platform): string | null {
  const parsed = parseKeybinding(binding)
  if (!parsed || parsed.doubleTapModifier) {
    return null
  }
  const key = ELECTRON_KEYS[parsed.key] ?? (SAME_NAME_KEY.test(parsed.key) ? parsed.key : null)
  if (!key) {
    return null
  }
  const mac = platform === 'darwin'
  const modifiers = [
    ...(parsed.meta || (parsed.mod && mac) ? [mac ? 'Command' : 'Super'] : []),
    ...(parsed.control || (parsed.mod && !mac) ? ['Control'] : []),
    ...(parsed.alt ? ['Alt'] : []),
    ...(parsed.shift ? ['Shift'] : [])
  ]
  return [...modifiers, key].join('+')
}
