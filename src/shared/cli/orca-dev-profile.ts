import { win32 } from 'node:path'

export function isOrcaDevProfile(env: NodeJS.ProcessEnv): boolean {
  const path = env.APIMES_STUDIO_USER_DATA_PATH
  if (!path) {
    return false
  }
  if (path === env.APIMES_STUDIO_DEV_USER_DATA_PATH) {
    return true
  }

  // Match the shared and per-worktree profiles from dev-instance-isolation on either separator.
  const name = win32.basename(path)
  return (
    /^(?:orca|apimes-studio)-dev$/.test(name) ||
    (/^(?:orca|apimes-studio)-dev-wt$/.test(win32.basename(win32.dirname(path))) &&
      /^[\da-f]{10}$/.test(name))
  )
}
