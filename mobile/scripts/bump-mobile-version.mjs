#!/usr/bin/env node
// Bumps expo.version and expo.android.versionCode in mobile/app.json together.
// Usage: node scripts/bump-mobile-version.mjs <patch|minor|major> [x.y.z]
// iOS needs nothing here: the iOS release resolves its build number from TestFlight.

import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { nextMobileVersion } from './android-release-guard.mts'

const appConfigPath =
  process.env.MOBILE_APP_CONFIG_PATH || path.resolve(import.meta.dirname, '..', 'app.json')
const [bump = 'patch', explicit = ''] = process.argv.slice(2)
if (!['patch', 'minor', 'major'].includes(bump)) {
  console.error(`Unknown bump "${bump}"; use patch, minor or major`)
  process.exit(1)
}

const raw = fs.readFileSync(appConfigPath, 'utf8')
const config = JSON.parse(raw)
const current = String(config.expo.version)
const next = nextMobileVersion(current, bump, explicit)
// Replace the two values in place so the rest of app.json keeps its formatting.
const updated = raw
  .replace(/("version":\s*)"[^"]*"/, `$1"${next.version}"`)
  .replace(/("versionCode":\s*)\d+/, `$1${next.versionCode}`)
const check = JSON.parse(updated).expo
if (check.version !== next.version || check.android.versionCode !== next.versionCode) {
  console.error('Could not update expo.version and expo.android.versionCode in app.json')
  process.exit(1)
}
fs.writeFileSync(appConfigPath, updated)

const outputPath = process.env.GITHUB_OUTPUT
if (outputPath) {
  fs.appendFileSync(outputPath, `version=${next.version}\nversion_code=${next.versionCode}\n`)
}
console.log(`APIMes Studio mobile ${current} -> ${next.version} (versionCode ${next.versionCode})`)
