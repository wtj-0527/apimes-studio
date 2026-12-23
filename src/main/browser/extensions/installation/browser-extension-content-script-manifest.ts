import { lstat, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import {
  BROWSER_EXTENSION_CONTENT_SCRIPT_FILE,
  BROWSER_EXTENSION_LEGACY_CONTENT_SCRIPT_FILE
} from '../../../../shared/browser/extensions/browser-extension-worker-api'

type Manifest = Record<string, unknown>
type ScriptEntry = { js: unknown[] }

function runsInIsolatedWorld(entry: unknown): entry is ScriptEntry {
  return (
    entry !== null &&
    typeof entry === 'object' &&
    'js' in entry &&
    Array.isArray(entry.js) &&
    entry.js.length > 0 &&
    !('world' in entry && entry.world === 'MAIN')
  )
}

/**
 * Lists Orca's content script first in each manifest content script that runs in the extension's
 * isolated world, so Orca's content-script APIs exist before the extension's own scripts run at
 * that entry's run_at. MAIN-world scripts have no extension APIs to fix. Null when no content
 * script runs there.
 */
export function withOrcaContentScript(
  manifest: Manifest,
  script = BROWSER_EXTENSION_CONTENT_SCRIPT_FILE
): Manifest | null {
  const entries = manifest.content_scripts
  if (!Array.isArray(entries) || !entries.some(runsInIsolatedWorld)) {
    return null
  }
  return {
    ...manifest,
    content_scripts: entries.map((entry: unknown) =>
      runsInIsolatedWorld(entry) ? { ...entry, js: [script, ...entry.js] } : entry
    )
  }
}

// A filename alone cannot distinguish a previous injection from an extension's own file.
export async function removeLegacyContentScript(
  directory: string,
  original: Manifest
): Promise<void> {
  const path = join(directory, BROWSER_EXTENSION_LEGACY_CONTENT_SCRIPT_FILE)
  if (!(await lstat(path).catch(() => null))?.isFile()) {
    return
  }
  const expected = withOrcaContentScript(original, BROWSER_EXTENSION_LEGACY_CONTENT_SCRIPT_FILE)
  if (!expected) {
    return
  }
  const current = await readFile(join(directory, 'manifest.json'), 'utf8')
    .then((text): unknown => JSON.parse(text))
    .catch(() => null)
  if (
    !current ||
    typeof current !== 'object' ||
    !('content_scripts' in current) ||
    !isDeepStrictEqual(current.content_scripts, expected.content_scripts)
  ) {
    return
  }
  const source = await readFile(path, 'utf8')
  if (source.includes('__orcaContentScriptApi') && source.includes('orcaContentScriptRelay')) {
    await rm(path, { force: true })
  }
}
