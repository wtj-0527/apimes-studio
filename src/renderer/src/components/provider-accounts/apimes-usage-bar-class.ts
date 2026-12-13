// APIMes fork layer (docs/apimes/FORK.md): one fill color for APIMes usage, so the status bar and the
// Settings plan cards show the same bar: green, yellow from 70% used, red from 90%.

/** Used % at which the percentage also turns red. */
export const APIMES_USAGE_URGENT_PERCENT = 90

export function apimesUsageBarClass(usedPercent: number): string {
  if (usedPercent >= APIMES_USAGE_URGENT_PERCENT) {
    return 'bg-destructive'
  }
  if (usedPercent >= 70) {
    return 'bg-status-warning'
  }
  return 'bg-status-success'
}
