// Mes fork layer (docs/mes/FORK.md): whether an agent's own login is known to be missing, for
// agents whose model listing does not say so. Grok's ACP lists its built-in models even when
// nobody signed in (no ~/.grok/auth.json, no XAI_API_KEY), so the picker would offer models that
// cannot run; signed out of both, the picker must stay empty and offer the two sign-ins.
import { readFile } from 'node:fs/promises'
import { getGrokAuthPath } from '../../rate-limits/providers/grok/grok-auth'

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

export async function ownLoginMissing(
  agent: string,
  deps: { env?: Env; readGrokAuth?: () => Promise<string> } = {}
): Promise<boolean> {
  const env = deps.env ?? process.env
  if (agent !== 'grok' || env.XAI_API_KEY?.trim()) {
    return false
  }
  const text = await (deps.readGrokAuth ?? (() => readFile(getGrokAuthPath(), 'utf8')))().catch(
    () => ''
  )
  return !grokAuthHoldsToken(text)
}
