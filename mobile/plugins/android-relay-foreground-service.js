const { withAndroidManifest } = require('expo/config-plugins')

// Relay notifications are a user-visible data stream. remoteMessaging is the Android 14
// foreground-service category intended for persistent messaging connections.
module.exports = function withAndroidRelayForegroundService(config) {
  return withAndroidManifest(config, (cfg) => {
    const manifest = cfg.modResults.manifest
    const permissions = (manifest['uses-permission'] ??= [])
    for (const name of [
      'android.permission.FOREGROUND_SERVICE',
      'android.permission.FOREGROUND_SERVICE_REMOTE_MESSAGING'
    ]) {
      if (!permissions.some((entry) => entry.$?.['android:name'] === name)) {
        permissions.push({ $: { 'android:name': name } })
      }
    }
    const application = manifest.application?.[0]
    if (!application) {
      return cfg
    }
    const services = (application.service ??= [])
    if (!services.some((entry) => entry.$?.['android:name'] === '.ApimesRelayForegroundService')) {
      services.push({
        $: {
          'android:name': '.ApimesRelayForegroundService',
          'android:exported': 'false',
          'android:foregroundServiceType': 'remoteMessaging'
        }
      })
    }
    return cfg
  })
}
