// APIMes fork layer (docs/apimes/FORK.md): whether an agent's own login is known to be missing, for
// agents whose model listing does not say so. Grok's ACP lists its built-in models even when
// nobody signed in (no ~/.grok/auth.json, no XAI_API_KEY), so the picker would offer models that
// cannot run; signed out of both, the picker must stay empty and offer the two sign-ins.
// The OpenCode family (OpenCode, OpenCode 2, Kilo, MiMo Code) does the same: their listings show
// bundled and free providers with no sign-in. Their sign-ins live in auth.json (`<cli> auth list`
// reads it) and, from OpenCode 2's schema on, in the database's credential and account tables.
import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { access, readFile } from 'node:fs/promises'
import { getGrokAuthPath } from '../../rate-limits/providers/grok/grok-auth'
import { readApimesStoredLogin } from '../../foreign-sqlite-readers/foreign-sqlite-reader-spawn'
import { dshOwnLoginMissing } from './apimes-dsh-own-key'

type Env = Readonly<Record<string, string | undefined>>

/** As readGrokAuthSession counts a sign-in: some entry of auth.json holds a token (`key`). */
export function grokAuthHoldsToken(text: string): boolean {
  try {
    const parsed: unknown = JSON.parse(text)
    return (
      typeof parsed === 'object' &&
      parsed !== null &&
      Object.values(parsed).some(
        (entry: unknown) =>
          typeof entry === 'object' &&
          entry !== null &&
          'key' in entry &&
          typeof entry.key === 'string' &&
          entry.key.length > 0
      )
    )
  } catch {
    return false
  }
}

const CREDENTIAL_FIELDS = new Set(['key', 'access', 'refresh'])

/** OpenCode stores `{type:'api',key}` and `{type:'oauth',access,refresh}`; any filled one is a sign-in. */
export function openCodeAuthHoldsCredential(text: string): boolean {
  try {
    const parsed: unknown = JSON.parse(text)
    return (
      typeof parsed === 'object' &&
      parsed !== null &&
      Object.values(parsed).some(
        (entry: unknown) =>
          typeof entry === 'object' &&
          entry !== null &&
          Object.entries(entry).some(
            ([field, value]: [string, unknown]) =>
              CREDENTIAL_FIELDS.has(field) && typeof value === 'string' && value.trim().length > 0
          )
      )
    )
  } catch {
    return false
  }
}

type OpenCodeFamilyStore = { dataDir: string; database: string }

/** Where each OpenCode-family CLI keeps auth.json and its database (xdg-basedir data path). */
export function openCodeFamilyStore(
  agent: string,
  env: Env,
  home: string = homedir()
): OpenCodeFamilyStore | null {
  const xdgData = env.XDG_DATA_HOME?.trim() || join(home, '.local', 'share')
  switch (agent) {
    case 'opencode':
    case 'opencode2': {
      const dataDir = join(xdgData, 'opencode')
      const selected = env.OPENCODE_DB?.trim()
      const database =
        selected && selected !== ':memory:' && isAbsolute(selected)
          ? selected
          : join(dataDir, selected && selected !== ':memory:' ? selected : 'opencode.db')
      return { dataDir, database }
    }
    case 'kilo': {
      const dataDir = join(xdgData, 'kilo')
      return { dataDir, database: join(dataDir, 'kilo.db') }
    }
    case 'mimo-code': {
      // MiMo's Global.Path.data: MIMOCODE_HOME/data when set (absolute), else xdg data/mimocode.
      const mimoHome = env.MIMOCODE_HOME?.trim()
      const dataDir =
        mimoHome && isAbsolute(mimoHome) ? join(mimoHome, 'data') : join(xdgData, 'mimocode')
      return { dataDir, database: join(dataDir, 'mimocode.db') }
    }
    default:
      return null
  }
}

type OwnLoginDeps = {
  env?: Env
  home?: string
  readGrokAuth?: () => Promise<string>
  readText?: (path: string) => Promise<string>
  readStoredLogin?: (database: string) => Promise<{ status: 'found' | 'missing' | 'unreadable' }>
  fileExists?: (path: string) => Promise<boolean>
  /** The DeepSeek key Settings saved (apimes-dsh-own-key.ts). */
  readSavedDeepSeekKey?: () => Promise<string | null>
}

export async function ownLoginMissing(agent: string, deps: OwnLoginDeps = {}): Promise<boolean> {
  const env = deps.env ?? process.env
  if (agent === 'grok') {
    if (env.XAI_API_KEY?.trim()) {
      return false
    }
    const text = await (deps.readGrokAuth ?? (() => readFile(getGrokAuthPath(), 'utf8')))().catch(
      () => ''
    )
    return !grokAuthHoldsToken(text)
  }
  if (agent === 'dsh') {
    // DSH lists its default model with no key, and a chat on it fails at the first send.
    return dshOwnLoginMissing(env, {
      ...(deps.home ? { home: deps.home } : {}),
      ...(deps.readText ? { readText: deps.readText } : {}),
      ...(deps.readSavedDeepSeekKey ? { readSaved: deps.readSavedDeepSeekKey } : {})
    })
  }
  const store = openCodeFamilyStore(agent, env, deps.home)
  if (!store) {
    return false
  }
  if (
    (agent === 'opencode' || agent === 'opencode2') &&
    env.OPENCODE_AUTH_CONTENT &&
    openCodeAuthHoldsCredential(env.OPENCODE_AUTH_CONTENT)
  ) {
    return false
  }
  const readText = deps.readText ?? ((path: string) => readFile(path, 'utf8'))
  const authText = await readText(join(store.dataDir, 'auth.json')).catch(() => '')
  if (openCodeAuthHoldsCredential(authText)) {
    return false
  }
  const fileExists =
    deps.fileExists ??
    ((path: string) =>
      access(path).then(
        () => true,
        () => false
      ))
  // Before the CLI's first run there is no database, and so no sign-in in it.
  if (!(await fileExists(store.database))) {
    return true
  }
  const stored = await (deps.readStoredLogin ?? readApimesStoredLogin)(store.database).catch(
    () => ({
      status: 'unreadable' as const
    })
  )
  // A database that would not open may hold a sign-in: keep the agent's list rather than hide it.
  return stored.status === 'missing'
}
