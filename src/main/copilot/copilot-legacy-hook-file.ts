// Mes fork layer (docs/mes/FORK.md): APIMes Studio keeps its Copilot hooks in
// `hooks/apimes-studio.json`. Builds before the rename used Orca's `hooks/orca.json`; their entries
// (commands under this app's own `~/.apimes-studio/agent-hooks/`) leave that file, so a hook never
// runs twice. Entries an installed Orca keeps there point under `~/.orca/` and stay.
import { randomUUID } from 'node:crypto'
import { readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { orcaFileNames, orcaHomeDirName } from '../../shared/branding/mes-machine-names'
import {
  createManagedCommandMatcher,
  removeManagedCommands,
  type ManagedCommandPredicate
} from '../agent-hooks/installation/commands/managed-hook-command-matching'
import { parseHooksJsonText } from '../agent-hooks/installation/configuration/hooks-json-read'
import { definitionsChanged } from './copilot-managed-hook-definitions'
import { getManagedScriptFileName } from './copilot-managed-script'

/** `hooks/<name>` in the Copilot home: APIMes Studio's own file name. */
export function copilotHookFileName(): string {
  return orcaFileNames('orca.json')[0]
}

function isUnderOwnHome(value: string | undefined): boolean {
  return (value ?? '').replaceAll('\\', '/').includes(`/${orcaHomeDirName()}/agent-hooks/`)
}

function ownLegacyCommandMatcher(): ManagedCommandPredicate {
  const managed = createManagedCommandMatcher(getManagedScriptFileName())
  const matches = (command: string | undefined): boolean =>
    managed(command) && isUnderOwnHome(command)
  return Object.assign(matches, {
    execForm: (args: readonly string[]): boolean =>
      (managed.execForm?.(args) ?? false) && isUnderOwnHome(args[1])
  })
}

/** Takes an earlier build's entries out of `hooks/orca.json`; the file goes once nothing is left.
 *  Asynchronous, off the install path: a leftover entry only fires a duplicate status event. */
export async function removeLegacyCopilotHooks(copilotHome: string): Promise<void> {
  const legacyName = orcaFileNames('orca.json')[1]
  const path = legacyName ? join(copilotHome, 'hooks', legacyName) : undefined
  const raw = path ? await readFile(path, 'utf8').catch(() => null) : null
  const config = raw === null ? null : parseHooksJsonText(raw)
  if (!path || !config?.hooks) {
    return
  }
  const isOwn = ownLegacyCommandMatcher()
  const hooks = { ...config.hooks }
  let changed = false
  for (const [eventName, definitions] of Object.entries(hooks)) {
    if (!Array.isArray(definitions)) {
      continue
    }
    const cleaned = removeManagedCommands(definitions, isOwn)
    changed = changed || definitionsChanged(definitions, cleaned)
    if (cleaned.length === 0) {
      delete hooks[eventName]
    } else {
      hooks[eventName] = cleaned
    }
  }
  if (!changed) {
    return
  }
  const { hooks: _hooks, version: _version, ...rest } = config
  if (Object.keys(hooks).length === 0 && Object.keys(rest).length === 0) {
    await rm(path, { force: true })
    return
  }
  const staged = `${path}.${randomUUID()}.tmp`
  await writeFile(staged, `${JSON.stringify({ ...config, hooks }, null, 2)}\n`)
  await rename(staged, path).catch(async (error: unknown) => {
    await rm(staged, { force: true })
    throw error
  })
}

/** Runs the cleanup in the background; a failure leaves the old entries for the next install. */
export function removeLegacyCopilotHooksLater(copilotHome: string): void {
  void removeLegacyCopilotHooks(copilotHome).catch((error: unknown) => {
    console.warn('[copilot-hooks] Could not clean up hooks/orca.json:', error)
  })
}
