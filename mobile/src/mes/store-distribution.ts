// Mes fork layer: App Store and Google Play builds may not point at purchases outside the store
// (App Store 3.1.1 / 3.1.3, Play Payments policy). Those builds keep subscription facts out of the
// app entirely: no subscribe link, no "this account has no Relay" line, no "buy on apimes.com" help.
// The sideloaded Android APK from download.apimes.com is not a store build.
let storeDistribution = false

export function isStoreDistribution(): boolean {
  return storeDistribution
}

/** Set once at startup (store-distribution-runtime.ts); tests flip it directly. */
export function setStoreDistribution(next: boolean): void {
  storeDistribution = next
}

/** iOS ships only through the App Store / TestFlight; Android is a store build only when built for Play. */
export function storeDistributionFor(os: string, playBuildFlag: string | undefined): boolean {
  return os === 'ios' || playBuildFlag === '1'
}
