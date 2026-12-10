import { app } from 'electron'
import { isMesForkActive } from '../../shared/branding/mes-fork-mode'

/**
 * Mes fork layer: Studio's own window DevTools are a developer tool. Packaged APIMes Studio builds
 * keep DevTools for pages in the built-in browser only; development builds and upstream keep all.
 */
export function mesAppWindowDevToolsAllowed(): boolean {
  return !isMesForkActive() || !app.isPackaged
}
