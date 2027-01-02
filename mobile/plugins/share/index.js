const { withDangerousMod, withEntitlementsPlist, withXcodeProject } = require('expo/config-plugins')
const fs = require('node:fs')
const path = require('node:path')

const limits = require('../../../src/shared/agent-session/chat-upload-limits.json')
const buildShareLabels = require('./share-labels')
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
    const icons = require('./share-agent-assets')(dir)
    const faces = fs
      .readdirSync(path.join(__dirname, '../../assets/bot-mascots'))
      .filter((file) => file.endsWith('.webp'))
    for (const face of faces) {
      fs.copyFileSync(path.join(__dirname, '../../assets/bot-mascots', face), path.join(dir, face))
    }
    for (const file of [
      'ShareDirectory.swift',
      'Share.swift',
      'Info.plist',
      'Share.entitlements',
      'PrivacyInfo.xcprivacy'
    ]) {
      fs.copyFileSync(path.join(__dirname, file), path.join(dir, file))
    }
    const labels = buildShareLabels()
    fs.writeFileSync(path.join(dir, 'ShareLabels.json'), JSON.stringify(labels))
    const fields = Object.entries(limits)
      .map(([key, value]) => `  static let ${key} = ${value}`)
      .join('\n')
    fs.writeFileSync(path.join(dir, 'Limits.swift'), `enum Limits {\n${fields}\n}\n`)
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
        `${cfg.ios.bundleIdentifier}.${name}`
      )
      project.addBuildPhase(
        [
          ...icons.map((file) => `${name}/${file}`),
          ...faces.map((face) => `${name}/${face}`),
          `${name}/PrivacyInfo.xcprivacy`,
          `${name}/ShareLabels.json`
        ],
        'PBXResourcesBuildPhase',
        'Resources',
        uuid
      )
      project.addBuildPhase(
        [`${name}/ShareDirectory.swift`, `${name}/Share.swift`, `${name}/Limits.swift`],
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
        INFOPLIST_FILE: `${name}/Info.plist`,
        CODE_SIGN_ENTITLEMENTS: `${name}/Share.entitlements`,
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
