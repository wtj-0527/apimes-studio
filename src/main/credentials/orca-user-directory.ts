import { orcaHomeDirName } from '../../shared/branding/apimes-machine-names'
import { mkdir, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'

export function orcaUserDir(): string {
  return join(homedir(), orcaHomeDirName())
}

export async function ensureOrcaUserDir(): Promise<void> {
  const dir = orcaUserDir()
  try {
    await stat(dir)
  } catch {
    await mkdir(dir, { recursive: true })
  }
}
