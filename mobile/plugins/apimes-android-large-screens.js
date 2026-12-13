const { AndroidConfig, withAndroidManifest } = require('expo/config-plugins')

// APIMes fork layer (docs/apimes/FORK.md): Google Play flags fixed orientations for large screens,
// which Android 16 ignores anyway. ML Kit's scanner screens (pulled in through expo-camera) are
// declared portrait-only in their library manifests; this removes the attribute at manifest merge.
// The main activity's fullUser (android-respect-rotation-lock.js) is not a restriction and stays.
const PORTRAIT_ONLY_LIBRARY_ACTIVITIES = [
  'com.google.mlkit.vision.codescanner.internal.GmsBarcodeScanningDelegateActivity',
  'com.google.mlkit.vision.documentscanner.internal.GmsDocumentScanningDelegateActivity'
]

function removeOrientationLocks(manifest) {
  AndroidConfig.Manifest.ensureToolsAvailable(manifest)
  const application = AndroidConfig.Manifest.getMainApplicationOrThrow(manifest)
  const activities = (application.activity ??= [])
  for (const name of PORTRAIT_ONLY_LIBRARY_ACTIVITIES) {
    const existing = activities.find((activity) => activity.$['android:name'] === name)
    if (existing) {
      delete existing.$['android:screenOrientation']
      existing.$['tools:remove'] = 'android:screenOrientation'
    } else {
      activities.push({ $: { 'android:name': name, 'tools:remove': 'android:screenOrientation' } })
    }
  }
  return manifest
}

module.exports = function withApimesAndroidLargeScreens(config) {
  return withAndroidManifest(config, (cfg) => {
    cfg.modResults = removeOrientationLocks(cfg.modResults)
    return cfg
  })
}
module.exports.removeOrientationLocks = removeOrientationLocks
module.exports.PORTRAIT_ONLY_LIBRARY_ACTIVITIES = PORTRAIT_ONLY_LIBRARY_ACTIVITIES
