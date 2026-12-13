// APIMes fork layer (docs/apimes/FORK.md): the bundled skills are APIMes Studio's. Skill sources
// (skill-stubs/, skill-guides/) carry the renamed text; the reference generator runs its output
// through apimesSkillText so a regenerated page stays renamed. Rerun after an upstream sync:
//   node config/scripts/skills/bundle-generation/apimes-skill-text.mjs text <markdown...>
//   node config/scripts/skills/bundle-generation/apimes-skill-text.mjs names <code...>
// Plugin API names (`orca/testing`, `engines.orca`, `--orca-*` theme tokens, `orca-plugin.json`,
// `orca.panels`) stay: the runtime still uses them. So does `orca-dev`, the dev-checkout CLI.
import { readFileSync, writeFileSync } from 'node:fs'

const SKILL_NAME =
  /(?<![\w-])orca-(cli|computer-use|emulator-android|emulator|jira|linear|per-workspace-env|plugin-authoring)(?![\w-])/g

// The Linux bullet exists because GNOME's screen reader owns `orca`; APIMes Studio's command is
// `apimes` everywhere (cliInstallCommandName), so the bullet goes.
const LINUX_BULLET =
  /- Otherwise, on Linux outside an Orca-managed terminal, use `orca-ide`\.[\s\S]*?on the user's machine\.\n/g

const TEXT = [
  [/- Otherwise, use `orca`\./g, '- Otherwise, use `apimes`.'],
  [/Plain `orca` targets/g, 'Plain `apimes` targets'],
  // The CLI by name (the plugin module `orca` keeps its name).
  [/the `orca` CLI/g, 'the `apimes` CLI'],
  [/Use `orca` when/g, 'Use `apimes` when'],
  [/forwards `orca` to/g, 'forwards `apimes` to'],
  [/Nothing to pass to `orca`;/g, 'Nothing to pass to `apimes`;'],
  [/`orca` or `orca\.exe`; `orca\.cmd`/g, '`apimes` or `apimes.exe`; `apimes.cmd`'],
  // A CLI invocation (`orca serve`, `orca pair`): APIMes Studio installs no `orca` command.
  [/(?<![\w/.@'"-])orca(?= [a-z])/g, 'apimes'],
  // The executable placeholder.
  [/\bORCA\b(?!_)/g, 'STUDIO'],
  [/\bOrca\b/g, 'APIMes Studio'],
  // Folder, scheme and repo-config names as src/shared/branding/apimes-brand.ts rewrites app copy.
  [/(~\/|%USERPROFILE%\\)\.orca(?![\w-])/g, '$1.apimes-studio'],
  [/\borca:\/\//g, 'apimes-studio://'],
  [/\borca\.yaml\b/g, 'apimes-studio.yaml'],
  [/(^|[\s`'"(])\.orca\//gm, '$1.apimes-studio/'],
  // Session addresses as src/shared/branding/apimes-brand.ts shows them.
  [/(?<![\w-])orca_session_id:/g, 'apimes_session_id:']
]

export function apimesSkillNames(text) {
  return text.replace(SKILL_NAME, 'apimes-studio-$1')
}

export function apimesSkillText(text) {
  const copy = TEXT.reduce(
    (current, [pattern, replacement]) => current.replace(pattern, replacement),
    text.replace(LINUX_BULLET, '')
  )
  return apimesSkillNames(copy)
}

if (import.meta.main) {
  const [mode, ...files] = process.argv.slice(2)
  const rewrite = { names: apimesSkillNames, text: apimesSkillText }[mode]
  if (!rewrite) {
    throw new Error('usage: apimes-skill-text.mjs text|names <file...>')
  }
  for (const file of files) {
    const before = readFileSync(file, 'utf8')
    const after = rewrite(before)
    if (after !== before) {
      writeFileSync(file, after)
    }
  }
}
