import { matchPluginFile, pluginFileBaseName, type PluginFileMatch } from './plugin-file-match'

/** Opens with this computer's default app. Editor keys contain a slash, so neither word is one. */
export const OPEN_WITH_DEFAULT_APP = 'system'
/** Opens in the app's own viewer rather than a plugin. */
export const OPEN_WITH_BUILT_IN = 'source'

const MAX_FILE_OPEN_CHOICES = 256
const MAX_KEY_LENGTH = 128
const MAX_CHOICE_LENGTH = 256

export type PluginFileOpenChoiceSettings = {
  /** What opens each file format on this computer: an editor key, or one of the two words above. */
  pluginFileOpenChoices?: Record<string, string>
}

/** The setting as a write or load carries it. */
export type PluginFileOpenChoiceSettingsInput = {
  [Key in keyof PluginFileOpenChoiceSettings]?: unknown
}

function isChoiceEntry(entry: [string, unknown]): entry is [string, string] {
  const [format, choice] = entry
  return (
    format.length > 0 &&
    format.length <= MAX_KEY_LENGTH &&
    !/[\\/]/.test(format) &&
    typeof choice === 'string' &&
    choice.length <= MAX_CHOICE_LENGTH &&
    (choice === OPEN_WITH_DEFAULT_APP || choice === OPEN_WITH_BUILT_IN || choice.includes('/'))
  )
}

/** Bounds the choices on every write and load; the newest survive the cap. */
export function normalizePluginFileOpenChoiceSettings(
  input: PluginFileOpenChoiceSettingsInput
): Partial<PluginFileOpenChoiceSettings> {
  if (!('pluginFileOpenChoices' in input)) {
    return {}
  }
  const value = input.pluginFileOpenChoices
  const entries: [string, unknown][] =
    value !== null && typeof value === 'object' && !Array.isArray(value)
      ? Object.entries(value)
      : []
  return {
    pluginFileOpenChoices: Object.fromEntries(
      entries.filter(isChoiceEntry).slice(-MAX_FILE_OPEN_CHOICES)
    )
  }
}

/** The format a choice is kept under: the longest extension these editors match, else the exact name. */
export function fileOpenFormat(filePath: string, editors: readonly PluginFileMatch[]): string {
  const extensions = editors.flatMap((editor) => {
    const match = matchPluginFile(filePath, editor)
    return match?.by === 'extension' ? [match.extension] : []
  })
  return extensions.reduce(
    (longest, extension) => (extension.length > longest.length ? extension : longest),
    extensions[0] ?? pluginFileBaseName(filePath)
  )
}

/** The format whose choice this file uses: its exact name, else its longest extension that has one. */
export function chosenFileOpenFormat(
  filePath: string,
  choices: Readonly<Record<string, string>>
): string | undefined {
  const name = pluginFileBaseName(filePath)
  for (let from = 0; from !== -1; from = name.indexOf('.', from + 1)) {
    const format = name.slice(from)
    if (Object.hasOwn(choices, format)) {
      return format
    }
  }
  return undefined
}

export function fileOpenChoice(
  filePath: string,
  choices: Readonly<Record<string, string>> | undefined
): string | undefined {
  const format = choices && chosenFileOpenFormat(filePath, choices)
  return format === undefined ? undefined : choices?.[format]
}

/** Longer formats this file also matches are dropped, or their older choice would still win. */
export function withFileOpenChoice(
  choices: Readonly<Record<string, string>> | undefined,
  filePath: string,
  format: string,
  choice: string
): Record<string, string> {
  const name = pluginFileBaseName(filePath)
  const kept = Object.entries(choices ?? {}).filter(
    ([held]) => held !== format && !(held.length > format.length && name.endsWith(held))
  )
  return Object.fromEntries([...kept, [format, choice]])
}
