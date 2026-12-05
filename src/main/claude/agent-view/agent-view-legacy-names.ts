// Mes fork layer (docs/mes/FORK.md): APIMes Studio's agent view is `apimes-studio-agent-view`. An
// earlier build kept its marker as `~/.claude/apimes-studio-agent-view.json` (owner `stablyai/orca/…`) and
// bound its shortcut to `command:orca-agent-view`; both move to the current names once, so the
// shortcut keeps its chord instead of a second one being taken.
import { readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import {
  isPlainObject,
  parseHooksJsonText
} from '../../agent-hooks/installation/configuration/hooks-json-read'
import { writeHooksJsonAsync } from '../../agent-hooks/installation/configuration/hooks-json-write-async'
import type { HooksConfig } from '../../agent-hooks/installation/configuration/hook-config-schema'
import {
  CLAUDE_AGENT_VIEW_COMMAND,
  CLAUDE_AGENT_VIEW_LEGACY_NAME
} from '../../../shared/agent-hook-listener/providers/claude/view/claude-agent-view'
import { applyEdits, modify } from 'jsonc-parser'
import { parseClaudeAgentViewBindings } from './agent-view-keybindings'
import { LEGACY_MARKER_NAME, LEGACY_OWNER, markerName, ownership } from './agent-view-binding-plan'

const readOptional = (path: string): Promise<string | null> =>
  readFile(path, 'utf8').catch(() => null)

/** `text` with every binding to the legacy command bound to the current one instead, edited in
 *  place so the rest of the user's file keeps its layout. */
export function withCurrentAgentViewCommand(text: string, config: HooksConfig): string {
  if (!Array.isArray(config.bindings)) {
    return text
  }
  const legacy = `command:${CLAUDE_AGENT_VIEW_LEGACY_NAME}`
  let next = text
  config.bindings.forEach((block, index) => {
    if (!isPlainObject(block) || !isPlainObject(block.bindings)) {
      return
    }
    for (const [chord, action] of Object.entries(block.bindings)) {
      if (action === legacy) {
        next = applyEdits(
          next,
          modify(
            next,
            ['bindings', index, 'bindings', chord],
            `command:${CLAUDE_AGENT_VIEW_COMMAND}`,
            {
              formattingOptions: { insertSpaces: true, tabSize: 2 }
            }
          )
        )
      }
    }
  })
  return next
}

/** Moves an earlier build's marker and shortcut to the current names; call under the config lock. */
export async function moveLegacyClaudeAgentView(configDir: string): Promise<void> {
  if (markerName === LEGACY_MARKER_NAME) {
    return
  }
  const legacyPath = join(configDir, LEGACY_MARKER_NAME)
  const legacyRaw = await readOptional(legacyPath)
  const legacy = legacyRaw === null ? null : parseHooksJsonText(legacyRaw)
  if (
    legacy?.owner !== LEGACY_OWNER ||
    (await readOptional(join(configDir, markerName))) !== null
  ) {
    return
  }
  const keybindingsPath = join(configDir, 'keybindings.json')
  const raw = await readOptional(keybindingsPath)
  const config = parseClaudeAgentViewBindings(raw)
  if (raw !== null && config) {
    const text = withCurrentAgentViewCommand(raw, config)
    if (text !== raw) {
      await writeHooksJsonAsync(keybindingsPath, {}, { serialized: text })
    }
  }
  await writeHooksJsonAsync(join(configDir, markerName), { ...legacy, owner: ownership.owner })
  await rm(legacyPath, { force: true })
}
