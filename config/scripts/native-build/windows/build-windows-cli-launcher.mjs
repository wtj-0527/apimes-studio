#!/usr/bin/env node

import { bunRuntimeFilename } from '../../../../src/shared/runtime/bun-aot-artifacts.ts'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { compileWindowsRustExecutable } from './windows-rust-executable-build.mjs'

function readArg(name) {
  const index = process.argv.indexOf(name)
  return index !== -1 ? process.argv[index + 1] : undefined
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const repoRoot = resolve(import.meta.dirname, '../../../..')
  const crateRoot = join(repoRoot, 'native', 'windows-cli-launcher')
  const iconPath = join(repoRoot, 'resources', 'build', 'icon.ico')
  const output = readArg('--output') ?? join(crateRoot, '.build', 'orca.exe')
  for (const binName of ['orca', 'apimes-studio-administrator-restart']) {
    compileWindowsRustExecutable({
      repoRoot,
      crateRoot,
      binName,
      label: binName === 'orca' ? 'Windows CLI launcher' : 'Windows administrator restart launcher',
      fingerprintInputs: [
        join(repoRoot, 'src/shared/runtime/bun-aot-artifacts.ts'),
        join(crateRoot, 'src', 'administrator_status.rs'),
        join(crateRoot, 'src', 'administrator_restart.rs'),
        join(crateRoot, 'src', 'administrator_launcher.rs'),
        iconPath,
        join(repoRoot, 'config/scripts/native-build/windows/build-windows-cli-launcher.mjs')
      ],
      arch: readArg('--arch'),
      installTarget: process.argv.includes('--install-target'),
      outputPath: binName === 'orca' ? output : join(dirname(output), `${binName}.exe`),
      buildEnv: (version) => ({
        APIMES_STUDIO_LAUNCHER_VERSION: version,
        APIMES_STUDIO_LAUNCHER_RUNTIME: bunRuntimeFilename('win32'),
        APIMES_STUDIO_LAUNCHER_ICON: iconPath,
        APIMES_STUDIO_LAUNCHER_FILENAME: binName === 'orca' ? 'apimes.exe' : `${binName}.exe`
      })
    })
  }
}
