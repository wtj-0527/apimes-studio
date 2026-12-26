import {
  chmodSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { toWslCallerPath } from '../hosts/wsl-caller-distro'

const SCREENSHOT_TTL_MS = 24 * 60 * 60 * 1000
const SCREENSHOT_CLEANUP_INTERVAL_MS = 60 * 60 * 1000
const SCREENSHOT_CLEANUP_MARKER = '.last-cleanup'
const SCREENSHOT_FILE_SUFFIX = /-(screenshot\.(png|jpg|img)|page\.pdf)$/

export type CliScreenshotTempDir = { envVar: string; dirName: string; legacyDirName?: string }

/** Saves a base64 capture (screenshot or PDF) where the CLI runs, so the agent can open the file. */
export function writeCliScreenshotTempFile(
  dir: CliScreenshotTempDir,
  requestId: string,
  data: string,
  extension: 'png' | 'jpg' | 'img' | 'pdf'
): { path: string; expiresAt: string } {
  const outputDir = screenshotTempDir(dir)
  cleanupExpiredScreenshots(
    outputDir,
    process.env[dir.envVar] || dir.legacyDirName === dir.dirName ? undefined : dir.legacyDirName
  )
  const name = extension === 'pdf' ? 'page' : 'screenshot'
  const path = join(outputDir, `${safeCliFileStem(requestId)}-${name}.${extension}`)
  writeFileSync(path, Buffer.from(data, 'base64'), { mode: 0o600 })
  return {
    // A WSL shell opens the Windows temp file through its drive mount, not as C:\...
    path: toWslCallerPath(path),
    expiresAt: new Date(Date.now() + SCREENSHOT_TTL_MS).toISOString()
  }
}

function screenshotTempDir(dir: CliScreenshotTempDir): string {
  const outputDir = process.env[dir.envVar] || join(tmpdir(), dir.dirName)
  mkdirSync(outputDir, { recursive: true, mode: 0o700 })
  assertOwnedDirectory(outputDir)
  chmodSync(outputDir, 0o700)
  return outputDir
}

function assertOwnedDirectory(outputDir: string): void {
  const stat = lstatSync(outputDir)
  if (!stat.isDirectory() || stat.isSymbolicLink()) {
    throw new Error(`Unsafe screenshot temp path: ${outputDir}`)
  }
  if (typeof process.getuid === 'function' && stat.uid !== process.getuid()) {
    throw new Error(`Screenshot temp path is not owned by the current user: ${outputDir}`)
  }
}

function cleanupExpiredScreenshots(outputDir: string, legacyDirName?: string): void {
  const now = Date.now()
  const markerPath = join(outputDir, SCREENSHOT_CLEANUP_MARKER)
  try {
    // Throttle synchronous cleanup scans across repeated screenshots.
    if (statSync(markerPath).mtimeMs > now - SCREENSHOT_CLEANUP_INTERVAL_MS) {
      return
    }
  } catch {
    // Missing or unreadable marker means this process should attempt cleanup.
  }

  const cutoff = now - SCREENSHOT_TTL_MS
  removeExpiredFiles(outputDir, cutoff)
  if (legacyDirName) {
    const legacy = join(tmpdir(), legacyDirName)
    try {
      assertOwnedDirectory(legacy)
      removeExpiredFiles(legacy, cutoff)
    } catch {
      // Never create a missing legacy directory or follow an unsafe one.
    }
  }
  try {
    writeFileSync(markerPath, `${now}\n`, { mode: 0o600 })
  } catch {
    // A failed cleanup marker must not hide the screenshot.
  }
}

function removeExpiredFiles(outputDir: string, cutoff: number): void {
  for (const entry of readdirSync(outputDir)) {
    if (!SCREENSHOT_FILE_SUFFIX.test(entry)) {
      continue
    }
    const path = join(outputDir, entry)
    try {
      if (statSync(path).mtimeMs < cutoff) {
        rmSync(path, { force: true })
      }
    } catch {
      // A raced temp file must not fail screenshot formatting.
    }
  }
}

function safeCliFileStem(value: string): string {
  return value.replaceAll(/[^a-zA-Z0-9._-]/g, '_')
}
