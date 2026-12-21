import { flushSync } from 'react-dom'

/** Commits `update` (closing a sheet, say) at once, so its focus trap and keyboard dismissal finish
 *  before a focus made in the same tap; iOS raises the keyboard only for a focus a tap makes. */
export function commitBeforeFocus(update: () => void): void {
  flushSync(update)
}
