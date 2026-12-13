import { orcaIdPrefix } from '../../branding/apimes-machine-names'
/** Guest-to-embedder message a page's window.close() sends instead of closing natively. */
export const BROWSER_GUEST_WINDOW_CLOSE_CHANNEL = `${orcaIdPrefix()}guest-window-close`
