#!/usr/bin/env node

import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { execFileSync } from 'node:child_process'
import {
  androidReleaseProblems,
  androidReleaseTag,
  nextMobileVersion
} from './android-release-guard.mts'

const mobileRoot = path.resolve(import.meta.dirname, '..')
const appConfigPath = process.env.MOBILE_APP_CONFIG_PATH || path.join(mobileRoot, 'app.json')
const androidTagRefPrefix = 'refs/tags/android-v'
const semverPattern = /^\d+\.\d+\.\d+$/

function input(name) {
  return (process.env[name] || '').trim()
}

function truthy(value) {
  return ['1', 'true', 'yes', 'on'].includes(value.trim().toLowerCase())
}

function fail(message) {
  console.error(message)
  process.exit(1)
}

function validateSemver(version, name) {
  if (!semverPattern.test(version)) {
    fail(`${name} must use x.y.z format`)
  }
}

function writeOutput(name, value) {
  const outputPath = process.env.GITHUB_OUTPUT
  if (!outputPath) {
    return
  }

  fs.appendFileSync(outputPath, `${name}=${value}\n`)
}

const config = JSON.parse(fs.readFileSync(appConfigPath, 'utf8'))
const expo = config.expo || fail('app.json is missing expo config')
const android = expo.android || fail('app.json is missing expo.android config')
let currentVersion = String(expo.version || '').trim()
validateSemver(currentVersion, 'Current mobile version')

let currentVersionCode = Number(android.versionCode)
if (!Number.isSafeInteger(currentVersionCode) || currentVersionCode <= 0) {
  fail('Current Android versionCode must be a positive integer')
}

const githubRef = input('GITHUB_REF')
const tagBuild = githubRef.startsWith(androidTagRefPrefix)
  ? githubRef.slice(androidTagRefPrefix.length)
  : ''
const tagVersion = tagBuild.split('-')[0]
const requestedVersion = input('MOBILE_ANDROID_RELEASE_VERSION')
const bumpPatch = truthy(input('MOBILE_ANDROID_BUMP_PATCH_VERSION'))

if (tagVersion) {
  validateSemver(tagVersion, 'Android release tag version')
}

if (requestedVersion) {
  validateSemver(requestedVersion, 'MOBILE_ANDROID_RELEASE_VERSION')
}

if (bumpPatch) {
  fail('MOBILE_ANDROID_BUMP_PATCH_VERSION is no longer supported; commit mobile/app.json first')
}

if (tagVersion && requestedVersion && tagVersion !== requestedVersion) {
  fail('Android release tag and requested version must agree')
}

// A tag rerun must reproduce the same version as the original manual dispatch.
const target = tagVersion || requestedVersion || currentVersion
if (target !== currentVersion) {
  const next = nextMobileVersion(currentVersion, 'patch')
  if (target !== next.version || next.versionCode <= currentVersionCode) {
    fail(`Choose the committed version ${currentVersion} or its next patch ${next.version}`)
  }
  currentVersion = next.version
  currentVersionCode = next.versionCode
}

const requestedVersionCode = input('MOBILE_ANDROID_VERSION_CODE')
const bumpVersionCode = truthy(input('MOBILE_ANDROID_BUMP_VERSION_CODE'))

if (requestedVersionCode || bumpVersionCode) {
  // Android rejects lower versionCode; bump dev builds too or shipped APKs block local installs.
  fail('Android versionCode changes must be committed in mobile/app.json before release')
}

const tag = androidReleaseTag(currentVersion, currentVersionCode)
if (githubRef.startsWith(androidTagRefPrefix) && githubRef !== `refs/tags/${tag}`) {
  fail(`Android release tag must match the selected build: ${tag}`)
}
const publishRelease =
  githubRef.startsWith(androidTagRefPrefix) || truthy(input('MOBILE_ANDROID_PUBLISH_RELEASE'))

const publishedManifestUrl =
  input('MOBILE_ANDROID_PUBLISHED_MANIFEST_URL') ||
  'https://download.apimes.com/android/latest.json'

async function readPublishedRelease() {
  const response = await fetch(publishedManifestUrl, { cache: 'no-store' })
  if (response.status === 404) {
    return null
  }
  if (!response.ok) {
    fail(
      `Could not read the published Android release (${publishedManifestUrl}: HTTP ${response.status})`
    )
  }
  const manifest = await response.json()
  const version = String(manifest.version || '')
  const versionCode = Number(manifest.versionCode)
  if (!semverPattern.test(version) || !Number.isSafeInteger(versionCode)) {
    fail(`The published Android release manifest is malformed (${publishedManifestUrl})`)
  }
  return { version, versionCode }
}

// Commit the release tag points to (peeled for annotated tags), or null when absent.
function releaseTagCommit(tagName) {
  const out = execFileSync(
    'git',
    ['ls-remote', 'origin', `refs/tags/${tagName}`, `refs/tags/${tagName}^{}`],
    {
      encoding: 'utf8'
    }
  )
  const lines = out
    .trim()
    .split('\n')
    .filter(Boolean)
    .map((line) => line.split('\t'))
  const peeled = lines.find(([, ref]) => ref.endsWith('^{}'))
  return (peeled || lines[0] || [null])[0]
}

// Build-only runs (artifact for testing) may rebuild anything; publishing may not.
if (publishRelease) {
  const commit =
    input('GITHUB_SHA') || execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
  const problems = androidReleaseProblems({
    version: currentVersion,
    versionCode: currentVersionCode,
    published: await readPublishedRelease(),
    tagCommit: releaseTagCommit(tag),
    commit
  })
  if (problems.length > 0) {
    fail(problems.join('\n'))
  }
}

// Apply only in the build checkout, after validation and before Expo prebuild.
if (currentVersion !== expo.version) {
  expo.version = currentVersion
  android.versionCode = currentVersionCode
  fs.writeFileSync(appConfigPath, `${JSON.stringify(config, null, 2)}\n`)
}

writeOutput('version', currentVersion)
writeOutput('android_version_code', String(currentVersionCode))
writeOutput('tag', tag)
writeOutput('publish_release', publishRelease ? 'true' : 'false')

console.log(`Prepared APIMes Studio Android ${currentVersion} (${currentVersionCode})`)
console.log(`Release tag: ${tag}`)
console.log(`Publish GitHub Release: ${publishRelease ? 'yes' : 'no'}`)
