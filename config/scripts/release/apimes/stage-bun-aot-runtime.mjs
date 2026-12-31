// APIMes fork layer: copies the optional Bun AOT runtime that .github/actions/build-bun-aot-runtime-asset
// built (apimes-studio-runtime-<platform>-<arch>[.exe]) into the release artifact as
// runtime/apimes-studio-runtime-<platform>-<arch>[.exe] plus its .sha256, the names the client asks
// the download site for (src/main/apimes/updates/apimes-bun-aot-runtime.ts). The runtime is
// optional: when Bun could not build it, this stages nothing and the release goes on without it.
//
// Usage: node stage-bun-aot-runtime.mjs <build dir> <out dir>

import { bunRuntimeAsset } from '../../../../src/shared/runtime/bun-aot-artifacts.ts'
import { createHash } from 'node:crypto'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync
} from 'node:fs'
import { join } from 'node:path'

const [buildDir, outDir] = process.argv.slice(2)
if (!buildDir || !outDir) {
  console.error('usage: stage-bun-aot-runtime.mjs <build dir> <out dir>')
  process.exit(2)
}

const binaries = existsSync(buildDir)
  ? readdirSync(buildDir).filter((name) =>
      /^(?:apimes-studio|orca)-runtime-[a-z0-9]+-[a-z0-9]+(\.exe)?$/.test(name)
    )
  : []
if (binaries.length === 0) {
  console.log(`::warning::No Bun AOT runtime in ${buildDir}; this release ships without it.`)
  process.exit(0)
}

mkdirSync(outDir, { recursive: true })
for (const name of binaries) {
  const [, platform, arch] = name.match(/-runtime-([a-z0-9]+)-([a-z0-9]+)/)
  const staged = bunRuntimeAsset(platform, arch)
  if (name !== staged && binaries.includes(staged)) {
    continue
  }
  const companion = name.includes('-darwin-') ? ['.libsqlite3.dylib'] : []
  for (const suffix of [...companion, '']) {
    const target = join(outDir, staged + suffix)
    copyFileSync(join(buildDir, name + suffix), target)
    const sha256 = createHash('sha256').update(readFileSync(target)).digest('hex')
    writeFileSync(`${target}.sha256`, `${sha256}  ${staged}${suffix}\n`)
    console.log(`${staged}${suffix} ${sha256}`)
  }
}
