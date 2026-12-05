import { APIMES_DAEMON_IDLE_TIMEOUT_ENV } from '../orcad-lifecycle/orcad-idle-exit'
import { APIMES_DAEMON_MANAGED_ACTIVATION_ROOT_ENV } from './orcad-managed-launch-env'

/** WSL-host launch marker; SSH guests and WSLg retain their original PATH. */
export const APIMES_DAEMON_WSL_HOST_ENV = 'APIMES_STUDIO_WSL_ORCAD_HOST'

/** Desktop-provided registry ID; guests cannot read it themselves. */
export const APIMES_DAEMON_WSL_DISTRO_GUID_ENV = 'APIMES_STUDIO_WSL_DISTRO_GUID'

/** The AppImage file `orca serve` runs from: orcad's slot has no Electron, so its browser helper launches this. */
export const APIMES_STUDIO_SERVE_APPIMAGE_ENV = 'APIMES_STUDIO_SERVE_APPIMAGE'

/** Set by local `orca serve`: this server shares the desktop's profile, so it asks like the desktop. */
export const APIMES_STUDIO_SERVE_DESKTOP_PROFILE_ENV = 'APIMES_STUDIO_SERVE_DESKTOP_PROFILE'

/** Remote and WSL servers have no card, so they keep installing every agent; local serve never grants. */
export function orcadGrantsUnaskedAgentHooks(env: NodeJS.ProcessEnv): boolean {
  return env[APIMES_STUDIO_SERVE_DESKTOP_PROFILE_ENV] !== '1'
}

/**
 * What a client puts in a server's launch env. A user's own `orcad` started from one of the
 * server's shells is not that server, so every pane scrubs these.
 */
export const APIMES_DAEMON_SERVER_LAUNCH_ENV_KEYS = [
  // Not client-managed.
  APIMES_DAEMON_MANAGED_ACTIVATION_ROOT_ENV,
  // Keeps the default idle window.
  APIMES_DAEMON_IDLE_TIMEOUT_ENV,
  // Not a WSL host: no migration capabilities, no /mnt/c refusal, no account-push wait.
  APIMES_DAEMON_WSL_HOST_ENV,
  APIMES_DAEMON_WSL_DISTRO_GUID_ENV,
  // A user's own orcad must look up its own installed app.
  APIMES_STUDIO_SERVE_APPIMAGE_ENV,
  // A user's own orcad has its own profile.
  APIMES_STUDIO_SERVE_DESKTOP_PROFILE_ENV
] as const
