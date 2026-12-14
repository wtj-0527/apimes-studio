#!/usr/bin/env node
// Manual bump or idempotent post-publication update for a single platform.
import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { compareSemver, nextMobileVersion } from './android-release-guard.mts'

const appConfigPath =
  process.env.MOBILE_APP_CONFIG_PATH || path.resolve(import.meta.dirname, '..', 'app.json')
const [bump = 'patch', explicit = ''] = process.argv.slice(2)
if (!['patch', 'minor', 'major'].includes(bump)) {
  console.error(`Unknown bump "${bump}"; use patch, minor or major`)
  process.exit(1)
}

const raw = fs.readFileSync(appConfigPath, 'utf8')
const config = JSON.parse(raw)
const platform = process.env.MOBILE_PLATFORM || 'android'
if (!['android', 'ios'].includes(platform)) {
  throw new Error('Unknown mobile platform')
}
const ios = platform === 'ios'
const current = ios ? config.expo.ios.version : config.expo.version
const published = process.env.PUBLISHED_VERSION
const valid = /^\d+\.\d+\.\d+$/
if (!valid.test(current) || (published && !valid.test(published))) {
  throw new Error('Invalid version')
}
if (published && compareSemver(current, published) > 0) {
  console.log(`${platform} already ahead of ${published}`)
  process.exit(0)
}
if (
  published &&
  !ios &&
  published !== current &&
  published !== nextMobileVersion(current, 'patch').version
) {
  throw new Error('Unexpected Android release')
}
const next = nextMobileVersion(published || current, bump, explicit)
if (!ios && next.versionCode <= config.expo.android.versionCode) {
  throw new Error('Android versionCode must increase')
}
// Only replace the selected fields. Reject ambiguous edits before writing.
const updated = ios
  ? raw.replace(/("ios":\s*\{[^{}]*?"version":\s*)"[^"]*"/, `$1"${next.version}"`)
  : raw
      .replace(/("version":\s*)"[^"]*"/, `$1"${next.version}"`)
      .replace(/("versionCode":\s*)\d+/, `$1${next.versionCode}`)
if (ios) {
  config.expo.ios.version = next.version
} else {
  config.expo.version = next.version
  config.expo.android.versionCode = next.versionCode
}
if (JSON.stringify(JSON.parse(updated)) !== JSON.stringify(config)) {
  throw new Error('Unexpected app.json change')
}
fs.writeFileSync(appConfigPath, updated)
if (process.env.GITHUB_OUTPUT) {
  fs.appendFileSync(process.env.GITHUB_OUTPUT, `version=${next.version}\n`)
}
console.log(`${platform} ${current} -> ${next.version}`)
