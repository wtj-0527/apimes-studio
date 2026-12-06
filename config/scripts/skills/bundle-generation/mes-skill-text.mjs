// Mes fork layer (docs/mes/FORK.md): the bundled skills are APIMes Studio's. Skill sources
// (skill-stubs/, skill-guides/) carry the renamed text; the reference generator runs its output
// through mesSkillText so a regenerated page stays renamed. Rerun after an upstream sync:
//   node config/scripts/skills/bundle-generation/mes-skill-text.mjs text <markdown...>
//   node config/scripts/skills/bundle-generation/mes-skill-text.mjs names <code...>
// Plugin API names (`orca/testing`, `engines.orca`, `--orca-*` theme tokens, `orca-plugin.json`,
// `orca.panels`) stay: the runtime still uses them. So does `orca-dev`, the dev-checkout CLI.
import { readFileSync, writeFileSync } from 'node:fs'

const SKILL_NAME =
  /(?<![\w-])orca-(cli|computer-use|emulator-android|emulator|jira|linear|per-workspace-env|plugin-authoring)(?![\w-])/g

// The Linux bullet exists because GNOME's screen reader owns `orca`; APIMes Studio's command is
// `apimes-studio` everywhere (cliInstallCommandName), so the bullet goes.
const LINUX_BULLET =
  /- Otherwise, on Linux outside an Orca-managed terminal, use `orca-ide`\.[\s\S]*?on the user's machine\.\n/g

const TEXT = [
  [/- Otherwise, use `orca`\./g, '- Otherwise, use `apimes-studio`.'],
  [/Plain `orca` targets/g, 'Plain `apimes-studio` targets'],
  // The CLI by name (the plugin module `orca` keeps its name).
  [/the `orca` CLI/g, 'the `apimes-studio` CLI'],
  [/Use `orca` when/g, 'Use `apimes-studio` when'],
  [/forwards `orca` to/g, 'forwards `apimes-studio` to'],
  [/Nothing to pass to `orca`;/g, 'Nothing to pass to `apimes-studio`;'],
  [
    /`orca` or `orca\.exe`; `orca\.cmd`/g,
    '`apimes-studio` or `apimes-studio.exe`; `apimes-studio.cmd`'
  ],
  // A CLI invocation (`orca serve`, `orca pair`): APIMes Studio installs no `orca` command.
  [/(?<![\w/.@'"-])orca(?= [a-z])/g, 'apimes-studio'],
  // The executable placeholder.
  [/\bORCA\b(?!_)/g, 'STUDIO'],
  [/\bOrca\b/g, 'APIMes Studio'],
  // Folder, scheme and repo-config names as src/shared/branding/mes-brand.ts rewrites app copy.
  [/(~\/|%USERPROFILE%\\)\.orca(?![\w-])/g, '$1.apimes-studio'],
  [/\borca:\/\//g, 'apimes-studio://'],
  [/\borca\.yaml\b/g, 'apimes-studio.yaml'],
  [/(^|[\s`'"(])\.orca\//gm, '$1.apimes-studio/']
]

export function mesSkillNames(text) {
  return text.replace(SKILL_NAME, 'apimes-studio-$1')
}

export function mesSkillText(text) {
  const copy = TEXT.reduce(
    (current, [pattern, replacement]) => current.replace(pattern, replacement),
    text.replace(LINUX_BULLET, '')
  )
  return mesSkillNames(copy)
}

if (import.meta.main) {
  const [mode, ...files] = process.argv.slice(2)
  const rewrite = { names: mesSkillNames, text: mesSkillText }[mode]
  if (!rewrite) {
    throw new Error('usage: mes-skill-text.mjs text|names <file...>')
  }
  for (const file of files) {
    const before = readFileSync(file, 'utf8')
    const after = rewrite(before)
    if (after !== before) {
      writeFileSync(file, after)
    }
  }
}
