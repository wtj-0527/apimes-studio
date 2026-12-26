import assert from 'node:assert/strict'
import { existsSync, writeFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import type { DesktopPath } from '../../../src/main/apimes/desktop-remote/desktop-path.ts'
export async function finish(dir: string, host: boolean, path: DesktopPath) {
  // Closing announces an end that the other side would report as a lost session, so stay silent.
  if (path.active) {
    path.active.send = () => {}
  }
  path.close()
  const [own, other] = host ? ['host', 'device'] : ['device', 'host']
  writeFileSync(`${dir}/${own}-stopped`, '')
  for (let i = 0; !existsSync(`${dir}/${other}-stopped`); i++) {
    assert(i < 500, 'other side did not stop')
    await delay(20)
  }
}
