import { mkdtemp, mkdir, readdir, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  deleteInstalledUpdatePackage,
  isInUpdaterPendingDir,
  recordDownloadedUpdate
} from './apimes-installed-update-cleanup'

let root: string
let userData: string
let pending: string

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'apimes-update-cleanup-'))
  userData = join(root, 'userData')
  pending = join(root, 'cache', 'apimes-studio-updater', 'pending')
  await mkdir(userData, { recursive: true })
  await mkdir(pending, { recursive: true })
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

async function download(version: string, name: string): Promise<string> {
  const file = join(pending, name)
  await writeFile(file, 'package')
  await writeFile(join(pending, 'update-info.json'), JSON.stringify({ fileName: name }))
  await recordDownloadedUpdate(userData, { version, downloadedFile: file })
  return file
}

describe('deleteInstalledUpdatePackage', () => {
  it('removes the package once the app runs the downloaded version', async () => {
    const file = await download('0.0.2', 'update-macos-arm64.zip')
    expect(await deleteInstalledUpdatePackage(userData, '0.0.2')).toBe(file)
    expect(await readdir(pending)).toEqual([])
    expect(await readdir(userData)).toEqual([])
  })

  it('also removes it when the app already runs a newer version', async () => {
    await download('0.0.2-nightly.171', 'apimes-studio-0.0.2-nightly.171-linux-x86_64.AppImage')
    expect(await deleteInstalledUpdatePackage(userData, '0.0.2-nightly.180')).not.toBeNull()
    expect(await readdir(pending)).toEqual([])
  })

  it('keeps a downloaded update that is not installed yet', async () => {
    const file = await download('0.0.3', 'apimes-studio-0.0.3-windows-x64-setup.exe')
    expect(await deleteInstalledUpdatePackage(userData, '0.0.2')).toBeNull()
    expect(existsSync(file)).toBe(true)
    expect(await readdir(userData)).toEqual(['apimes-downloaded-update.json'])
  })

  it('leaves update-info.json that names a newer download', async () => {
    const old = await download('0.0.2', 'old.zip')
    await writeFile(join(pending, 'update-info.json'), JSON.stringify({ fileName: 'new.zip' }))
    await deleteInstalledUpdatePackage(userData, '0.0.2')
    expect(existsSync(old)).toBe(false)
    expect(await readdir(pending)).toEqual(['update-info.json'])
  })

  it('does nothing without a record', async () => {
    expect(await deleteInstalledUpdatePackage(userData, '0.0.2')).toBeNull()
  })
})

describe('isInUpdaterPendingDir', () => {
  it("accepts only files in electron-updater's pending folder", () => {
    expect(isInUpdaterPendingDir('/c/apimes-studio-updater/pending/a.zip')).toBe(true)
    expect(isInUpdaterPendingDir('/c/apimes-studio-updater/a.zip')).toBe(false)
    expect(isInUpdaterPendingDir('/home/u/Downloads/pending/a.zip')).toBe(false)
  })

  it('does not record a download outside that folder', async () => {
    await recordDownloadedUpdate(userData, { version: '0.0.2', downloadedFile: '/tmp/x/a.zip' })
    expect(await readdir(userData)).toEqual([])
  })
})
