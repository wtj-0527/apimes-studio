const { withAppBuildGradle } = require('expo/config-plugins')

const guard = `
tasks.configureEach { task ->
    if (task.name ==~ /process.+ManifestForPackage/) {
        task.doLast {
            def manifests = task.outputs.files.asFileTree.matching { include '**/AndroidManifest.xml' }.files
            if (manifests.empty) throw new GradleException("Missing packaged Android manifest")
            manifests.each { manifest ->
                def xml = manifest.getText('UTF-8')
                if (xml.contains('androidx.work.WorkManagerInitializer')) {
                    throw new GradleException("Unexpected eager WorkManager initialization in " + manifest)
                }
                def foreground = (xml =~ /android\\.permission\\.FOREGROUND_SERVICE\\w*/).collect { it.toString() } as Set
                if (foreground != ['android.permission.FOREGROUND_SERVICE', 'android.permission.FOREGROUND_SERVICE_REMOTE_MESSAGING'] as Set) {
                    throw new GradleException("Unexpected foreground service permissions " + foreground + " in " + manifest)
                }
                if (xml.contains('android.permission.REQUEST_INSTALL_PACKAGES') ||
                    !xml.contains('android.permission.RUN_USER_INITIATED_JOBS')) {
                    throw new GradleException("Unexpected download permissions in " + manifest)
                }
            }
        }
    }
}
`
module.exports = function withAndroidDownloadPermissions(config) {
  return withAppBuildGradle(config, (cfg) => {
    if (!cfg.modResults.contents.includes(guard)) {
      cfg.modResults.contents += guard
    }
    return cfg
  })
}
