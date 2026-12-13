// Change only template build identity to model an app update bundling a newer orcad.
import { createHash } from 'node:crypto'
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import {
  APIMES_DAEMON_TEMPLATE_MANIFEST_FILENAME,
  APIMES_DAEMON_VERSION
} from '../../../src/shared/remote-runtime/orcad-distribution/orcad-artifacts'

const ENTRY = 'apimes-studiod.js'

/** Rewrites `templateDir` in place; its manifest keeps verifying. */
export function makeOrcadTemplateVariant(templateDir: string, tag: string): void {
  const entry = path.join(templateDir, ENTRY)
  appendFileSync(entry, `\n// orcad e2e template variant ${tag}\n`)
  const manifestPath = path.join(templateDir, APIMES_DAEMON_TEMPLATE_MANIFEST_FILENAME)
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  manifest.commonSha256[ENTRY] = createHash('sha256').update(readFileSync(entry)).digest('hex')
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`)
}

/** The host's activation record, read the way a client reads it. */
export function readHostOrcadActivation(exec: (command: string) => string): {
  active?: string
  previous?: string
  activeAppVersion?: string
} {
  return JSON.parse(exec('cat "$HOME/.apimes-studio-remote/apimes-studiod-active.json"'))
}

export function isOrcadFullVersion(value: unknown): boolean {
  return typeof value === 'string' && value.startsWith(`${APIMES_DAEMON_VERSION}+`)
}
