const disabled = new Set(process.env.APIMES_STUDIO_DISABLED_DESKTOP_FEATURES?.split(','))
export function desktopFeature(
  name: 'renew' | 'grace' | 'resume' | 'migration' | 'heartbeat' | 'notice'
) {
  return !disabled.has(name)
}
