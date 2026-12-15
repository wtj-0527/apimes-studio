import { packagedProductIdentity } from '../../shared/branding/apimes-package-identity'

export function baseTooltip(dev: { label: string | null } | null): string {
  const { productName } = packagedProductIdentity()
  if (!dev) {
    return productName
  }
  return dev.label ? `${productName} DEV (${dev.label})` : `${productName} DEV`
}
