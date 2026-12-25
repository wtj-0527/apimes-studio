const { withDangerousMod, withEntitlementsPlist, withXcodeProject } = require('expo/config-plugins')
const fs = require('node:fs')
const path = require('node:path')

const limits = require('../../../src/shared/agent-session/chat-upload-limits.json')
const name = 'ShareExtension'
const groups = 'com.apple.security.application-groups'
const group = 'group.com.apimes.studio.share'

module.exports = function withIncomingShare(config) {
  withDangerousMod(config, [
    'android',
    (cfg) => {
      const dir = path.join(cfg.modRequest.platformProjectRoot, 'app/src/main/assets')
      fs.mkdirSync(dir, { recursive: true })
      fs.writeFileSync(path.join(dir, 'chat-upload-limits.json'), JSON.stringify(limits))
      return cfg
    }
  ])
  withEntitlementsPlist(config, (cfg) => {
    cfg.modResults[groups] = [...new Set([...(cfg.modResults[groups] ?? []), group])]
    return cfg
  })
  return withXcodeProject(config, (cfg) => {
    const project = cfg.modResults
    const dir = path.join(cfg.modRequest.platformProjectRoot, name)
    fs.mkdirSync(dir, { recursive: true })
    for (const file of [
      'Share.swift',
      'Info.plist',
      'Share.entitlements',
      'PrivacyInfo.xcprivacy'
    ]) {
      fs.copyFileSync(path.join(__dirname, file), path.join(dir, file))
    }
    const labels = {}
    const extra = require('./extension-labels.json')
    for (const [locale, extension] of Object.entries(extra)) {
      const folder = locale === 'zh-Hant' ? 'apimes-locale-fill' : 'locales'
      const catalog = JSON.parse(
        fs.readFileSync(path.join(__dirname, '../../src/i18n', folder, locale + '.json'), 'utf8')
      ).incomingShare
      if (!catalog) {
        throw new Error('Missing share translation for ' + locale)
      }
      labels[locale] = {
        ...catalog,
        ...extension,
        errorSize: catalog.errorSize.replace('{{limit}}', String(limits.fileBytes / 1000000)),
        errorTotal: catalog.errorTotal.replace('{{limit}}', String(limits.batchBytes / 1000000))
      }
    }
    fs.writeFileSync(path.join(dir, 'ShareLabels.json'), JSON.stringify(labels))
    fs.writeFileSync(
      path.join(dir, 'Limits.swift'),
      'enum Limits {\n' +
        Object.entries(limits)
          .map(([key, value]) => '  static let ' + key + ' = ' + value)
          .join('\n') +
        '\n}\n'
    )
    if (
      !Object.values(project.pbxNativeTargetSection()).some(
        (t) => t.name?.replaceAll('"', '') === name
      )
    ) {
      // xcode only links the targets if both sections already exist.
      project.hash.project.objects.PBXTargetDependency ??= {}
      project.hash.project.objects.PBXContainerItemProxy ??= {}
      const { uuid } = project.addTarget(
        name,
        'app_extension',
        name,
        cfg.ios.bundleIdentifier + '.' + name
      )
      project.addBuildPhase(
        [name + '/PrivacyInfo.xcprivacy', name + '/ShareLabels.json'],
        'PBXResourcesBuildPhase',
        'Resources',
        uuid
      )
      project.addBuildPhase(
        [name + '/Share.swift', name + '/Limits.swift'],
        'PBXSourcesBuildPhase',
        'Sources',
        uuid
      )
    }
    for (const entry of Object.values(project.pbxXCBuildConfigurationSection())) {
      const settings = entry.buildSettings
      if (settings?.PRODUCT_NAME?.replaceAll('"', '') !== name) {
        continue
      }
      Object.assign(settings, {
        INFOPLIST_FILE: name + '/Info.plist',
        CODE_SIGN_ENTITLEMENTS: name + '/Share.entitlements',
        APPLICATION_EXTENSION_API_ONLY: 'YES',
        SWIFT_VERSION: '5.0',
        IPHONEOS_DEPLOYMENT_TARGET: '16.4',
        TARGETED_DEVICE_FAMILY: '"1,2"',
        MARKETING_VERSION: cfg.ios.version ?? cfg.version,
        CURRENT_PROJECT_VERSION: cfg.ios.buildNumber
      })
    }
    return cfg
  })
}
