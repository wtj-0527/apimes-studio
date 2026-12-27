import { createHash } from 'node:crypto'
import { readFileSync, realpathSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { APIMES_DAEMON_SERVER_ENTRY_FILENAME } from '../../shared/remote-runtime/orcad-distribution/orcad-artifacts'
import { assertOrcadServerRuntime } from './runtime-launch/orcad-bundled-runtime'
import { enableOrcadCompileCache } from './runtime-launch/orcad-compile-cache'

declare const APIMES_DAEMON_SERVER_SHA256: string

// launcher.cjs loads this on the server's own Node and reports what it throws.
assertOrcadServerRuntime()
const entry = realpathSync(process.argv[1] ?? __filename)
const server = join(dirname(entry), APIMES_DAEMON_SERVER_ENTRY_FILENAME)
if (
  createHash('sha256').update(readFileSync(server)).digest('hex') !== APIMES_DAEMON_SERVER_SHA256
) {
  throw new Error('The APIMes Studio server does not match its launcher')
}

async function loadServer(): Promise<void> {
  await enableOrcadCompileCache(dirname(entry), APIMES_DAEMON_SERVER_SHA256)
  createRequire(entry)(server)
}

void loadServer()
