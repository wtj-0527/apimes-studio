// APIMes fork layer (docs/apimes/FORK.md): managed hook scripts carry APIMes Studio's variable names.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { setApimesUpstreamTestMode } from '../../shared/branding/apimes-fork-mode'

let dir: string

beforeEach(() => {
  setApimesUpstreamTestMode(false)
  vi.resetModules()
  dir = mkdtempSync(join(tmpdir(), 'apimes-hook-script-'))
})
afterEach(() => {
  setApimesUpstreamTestMode(true)
  rmSync(dir, { recursive: true, force: true })
})

const script = [
  '#!/bin/sh',
  'orca_hook_cache_read() { :; }',
  'orca_curl_tok=$APIMES_STUDIO_AGENT_HOOK_TOKEN',
  'echo "$orca_curl_tok" "${orca_curl_tok:-}"',
  'f=$(mktemp "${TMPDIR:-/tmp}/.orca-hook-curl.XXXXXX")',
  ''
].join('\n')
const renamed = [
  '#!/bin/sh',
  'apimes_studio_hook_cache_read() { :; }',
  'apimes_studio_curl_tok=$APIMES_STUDIO_AGENT_HOOK_TOKEN',
  'echo "$apimes_studio_curl_tok" "${apimes_studio_curl_tok:-}"',
  'f=$(mktemp "${TMPDIR:-/tmp}/.apimes-studio-hook-curl.XXXXXX")',
  ''
].join('\n')

it('writes hook scripts with APIMes Studio’s variable names, and leaves a current one alone', async () => {
  const { writeManagedScript } =
    await import('../agent-hooks/installation/scripts/managed-hook-script-write')
  const { refreshManagedScriptIfPresent } =
    await import('../agent-hooks/installation/scripts/managed-hook-script-refresh')
  const path = join(dir, 'hook.sh')
  writeManagedScript(path, script)
  expect(readFileSync(path, 'utf8')).toBe(renamed)
  await expect(refreshManagedScriptIfPresent(path, script)).resolves.toBe(true)
  expect(readFileSync(path, 'utf8')).toBe(renamed)
})

it('writes binary content as is', async () => {
  const { orcaScriptVariables } = await import('./apimes-hook-script-names')
  const bytes = Buffer.from('orca_x')
  expect(orcaScriptVariables(bytes)).toBe(bytes)
})
