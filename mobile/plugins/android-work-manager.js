const {
  AndroidConfig,
  withAndroidManifest,
  withMainApplication,
  withAppBuildGradle
} = require('expo/config-plugins')

module.exports = function withWorkManager(config) {
  config = withAndroidManifest(config, (cfg) => {
    cfg.modResults.manifest.$['xmlns:tools'] = 'http://schemas.android.com/tools'
    const application = AndroidConfig.Manifest.getMainApplicationOrThrow(cfg.modResults)
    const providers = (application.provider ??= [])
    const name = 'androidx.startup.InitializationProvider'
    let startup = providers.find((provider) => provider.$['android:name'] === name)
    if (!startup) {
      startup = {
        $: {
          'android:name': name,
          'android:authorities': '${applicationId}.androidx-startup',
          'android:exported': 'false'
        }
      }
      providers.push(startup)
    }
    const initializer = 'androidx.work.WorkManagerInitializer'
    startup['meta-data'] = [
      ...(startup['meta-data'] ?? []).filter((entry) => entry.$['android:name'] !== initializer),
      { $: { 'android:name': initializer, 'tools:node': 'remove' } }
    ]
    return cfg
  })
  config = withAppBuildGradle(config, (cfg) => {
    const dependency = "implementation 'androidx.work:work-runtime:2.10.1'"
    if (!cfg.modResults.contents.includes(dependency)) {
      cfg.modResults.contents += `\ndependencies { ${dependency} }\n`
    }
    return cfg
  })
  return withMainApplication(config, (cfg) => {
    const app = cfg.modResults
    const declaration = 'class MainApplication : Application(), ReactApplication {'
    const provider = 'androidx.work.Configuration.Provider'
    if (app.contents.includes(provider)) {
      return cfg
    }
    if (!app.contents.includes(declaration)) {
      throw new Error('Update the WorkManager provider for the new Expo MainApplication template')
    }
    app.contents = app.contents.replace(
      declaration,
      `class MainApplication : Application(), ReactApplication, ${provider} {
  override val workManagerConfiguration: androidx.work.Configuration
    get() = androidx.work.Configuration.Builder().build()
`
    )
    return cfg
  })
}
