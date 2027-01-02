import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const scratch = mkdtempSync(join(tmpdir(), 'relay-stop-'))
const host = '127.0.0.2'
const receipt = {
  version: 1, cell: 'us', generation: 'g', sequence: 1, sha256: '0'.repeat(64), day: '2027-01-01'
}
const state = {
  receipt, topology: 'scheduler', generation: 'g', cell: 'us', pid: 123,
  admission: crypto.randomUUID(), paused: true, ready: true, sealed: false, pendingPeer: false
}
const server = createServer((request, response) => {
  if (request.url.endsWith('/prepare')) {
    state.sealed = true
  }
  response.end(JSON.stringify(request.url.startsWith('/receipt') ? receipt : state))
})
try {
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, host, resolve))
  const { port } = server.address()
  writeFileSync(join(scratch, 'systemctl'), `#!/bin/sh
case "$1:$3" in
  show:MainPID) echo 123 ;;
  show:ActiveState) echo inactive ;;
  show:Result) echo success ;;
  show:ExecMainCode) echo 1 ;;
  show:ExecMainStatus) echo 0 ;;
  stop:) touch "$RELAY_OPERATOR_LOCK.stopped" ;;
  *) exit 1 ;;
esac
`, { mode: 0o755 })
  const lock = join(scratch, 'lock')
  const env = {
    ...process.env,
    PATH: `${scratch}:${process.env.PATH}`,
    RELAY_OPERATOR_LOCK: lock,
    RELAY_SYSTEMD_UNIT: 'fixture.service',
    PORT: String(port),
    APIMES_STUDIO_RELAY_LISTEN_HOST: host,
    APIMES_STUDIO_RELAY_MAINTENANCE_SECRET: 'fixture',
    APIMES_STUDIO_RELAY_JOURNAL_GENERATION: 'g',
    APIMES_STUDIO_RELAY_REPORT_URL: `http://${host}:${port}`,
    APIMES_STUDIO_RELAY_BATCH_SECRET: 'fixture',
    APIMES_STUDIO_RELAY_HK_LOCAL_PORT: String(port),
    APIMES_STUDIO_RELAY_HK_MAINTENANCE_SECRET: 'fixture'
  }
  for (const disabled of [false, true]) {
    state.forwarderDisabled = disabled
    const code = await new Promise((resolve, reject) => {
      spawn('bash', ['forwarder/guarded-action.sh', 'primary', 'stop'], {
        cwd: fileURLToPath(new URL('../', import.meta.url)), env, stdio: 'inherit'
      }).once('error', reject).once('exit', resolve)
    })
    assert.equal(code, disabled ? 0 : 1)
    assert.equal(state.sealed, disabled)
    assert.equal(existsSync(`${lock}.stopped`), disabled)
  }
} finally {
  server.close()
  rmSync(scratch, { recursive: true, force: true })
}
