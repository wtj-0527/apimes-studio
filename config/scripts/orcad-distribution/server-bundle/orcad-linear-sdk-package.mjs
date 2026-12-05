import { build } from 'esbuild'
import { join } from 'node:path'
import { APIMES_DAEMON_LINEAR_SDK_ENTRY } from '../../../../src/shared/remote-runtime/orcad-distribution/orcad-artifacts.ts'
import { APIMES_DAEMON_SERVER_BUILD_TARGET } from './orcad-entry-build.mjs'

// Bundle @linear/sdk into one CJS file for lazy require: copying would expose chunk names that change each release.
export async function stageOrcadLinearSdk(root, outputDir) {
  await build({
    stdin: {
      contents: "module.exports = require('@linear/sdk')",
      resolveDir: root,
      sourcefile: 'orcad-linear-sdk-entry.js'
    },
    bundle: true,
    platform: 'node',
    target: APIMES_DAEMON_SERVER_BUILD_TARGET,
    format: 'cjs',
    outfile: join(outputDir, APIMES_DAEMON_LINEAR_SDK_ENTRY),
    minify: true,
    sourcemap: false,
    logLevel: 'error'
  })
}
