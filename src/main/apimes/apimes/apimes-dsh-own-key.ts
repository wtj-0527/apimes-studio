// APIMes fork layer (docs/apimes/FORK.md): DeepSeek Harness's own account. Settings > AI provider
// accounts > DeepSeek API saves a key for the balance in the status bar; Studio hands the same key
// to DSH chats as DEEPSEEK_API_KEY, so one key serves the balance and the official DeepSeek route
// (王总 12-12). DSH reads its key from its credentials file (`dsh web` writes it) or that variable;
// with neither, its official models cannot run, so the picker leaves them out (apimes-own-sign-in.ts).
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { parse } from 'yaml'
import { isApimesForkActive } from '../../../shared/branding/apimes-fork-mode'
import { readSavedDeepSeekApiKey } from '../../deepseek/deepseek-api-key-store'

const KEY_ENV = 'DEEPSEEK_API_KEY'

type Env = Readonly<Record<string, string | undefined>>

let savedKey: string | null = null

/** Re-reads the key Settings saved; an unreadable one counts as none. */
export async function refreshDshOwnKey(
  read: () => Promise<string | null> = readSavedDeepSeekApiKey
): Promise<string | null> {
  savedKey = isApimesForkActive() ? await read().catch(() => null) : null
  return savedKey
}

/** DSH's launch variables for the saved key (DSH_LAUNCH_SPEC's env); none without one. */
export function dshOwnKeyEnv(): Record<string, string> {
  return savedKey ? { [KEY_ENV]: savedKey } : {}
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Whether DSH's credentials file holds a DeepSeek key: its `refs` (the web Models page writes
 *  DEEPSEEK_API_KEY there) or an API-key record of a DeepSeek provider. */
export function dshCredentialsHoldDeepSeekKey(text: string): boolean {
  let parsed: unknown
  try {
    parsed = parse(text)
  } catch {
    return false
  }
  if (!isRecord(parsed)) {
    return false
  }
  const refs = isRecord(parsed.refs) ? parsed.refs : {}
  const ref = refs[KEY_ENV]
  if (typeof ref === 'string' && ref.trim()) {
    return true
  }
  const records = isRecord(parsed.records) ? parsed.records : {}
  return Object.entries(records).some(
    ([key, record]) =>
      key.startsWith('llm-deepseek') && isRecord(record) && record.kind === 'api-key'
  )
}

/** DSH has no DeepSeek key: none in the environment, none saved in Settings, none in its file. */
export async function dshOwnLoginMissing(
  env: Env,
  deps: {
    home?: string
    readText?: (path: string) => Promise<string>
    readSaved?: () => Promise<string | null>
  } = {}
): Promise<boolean> {
  if (env[KEY_ENV]?.trim()) {
    return false
  }
  if (await refreshDshOwnKey(deps.readSaved)) {
    return false
  }
  const dshHome = env.DSH_HOME?.trim() || join(deps.home ?? homedir(), '.dsh')
  const readText = deps.readText ?? ((path: string) => readFile(path, 'utf8'))
  const text = await readText(join(dshHome, '.credentials.yaml')).catch(() => '')
  return !dshCredentialsHoldDeepSeekKey(text)
}
