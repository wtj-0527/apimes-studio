import { packagedProductIdentity } from '../../shared/branding/apimes-package-identity'

export function baseTooltip(dev: { label: string | null } | null): string {
  const { displayName } = packagedProductIdentity()
  if (!dev) {
    return displayName
  }
  return dev.label ? `${displayName} DEV (${dev.label})` : `${displayName} DEV`
}
