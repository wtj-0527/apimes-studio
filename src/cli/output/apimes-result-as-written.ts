// APIMes fork layer (docs/apimes/FORK.md): the CLI renames what it prints (apimes-cli-output-brand.ts),
// but titles, messages, transcripts, terminal output and paths in a result are people's, agents' and
// tools' words: they are marked here, before a formatter mixes them with the CLI's own.
import { applyApimesAgentBrand, applyApimesBrand, verbatim } from '#shared/branding/apimes-brand'
import { brandAppSentences } from '#shared/branding/apimes-app-sentences'
import { isApimesForkActive } from '#shared/branding/apimes-fork-mode'
import {
  APIMES_STUDIO_DISPATCH_STATUS_TASK_MARKER,
  dispatchPreambleAsSaved,
  findOrcaDispatchTaskMarkerIndex
} from '#shared/orchestration/workers/orca-dispatch-status-prompt'

const CONTENT_FIELD =
  /^(?:title|subject|body|objective|description|doneMeans|closeNote|spec|taskSpec|task_spec|taskTitle|task_title|displayName|display_name|name|label|labels|prompt|answer|question|questions|content|treeText|tail|output|stdout|stderr|data|chatTitle|paneTitle|comment|comments|report|progressNote|progress_note|snippet|preview|text|gist|path|paths|cwd|dir|directory|worktreePath|worktree_path|branch|baseRef|url|id|selector|blocks|transcript|file|files|lines|message_body|payload|html|value)$/
// Deep enough for any reply, shallow enough that a cycle cannot hang the CLI.
const MAX_DEPTH = 32

const written = (text: string): string => {
  if (!/orca/i.test(text)) {
    return text
  }
  // An older computer's own sentence still says Orca; everything else is as its writer left it.
  return verbatim(brandAppSentences(text))
}

/** A worker's brief: the app's part is named, the task below it is its coordinator's words. */
function briefAsWritten(preamble: string): string {
  const task = findOrcaDispatchTaskMarkerIndex(preamble)
  const at = task === -1 ? preamble.length : task + APIMES_STUDIO_DISPATCH_STATUS_TASK_MARKER.length
  const own = preamble.slice(0, at)
  // Named by the host that wrote it, unless that host is on an earlier version.
  const named = dispatchPreambleAsSaved(own) === own ? applyApimesAgentBrand(own) : own
  return verbatim(named + preamble.slice(at))
}

/** `result` with other people's words marked to print as written. */
export function resultAsWritten<T>(result: T): T
export function resultAsWritten(result: unknown): unknown {
  const walk = (value: unknown, content: boolean, depth: number): unknown => {
    if (typeof value === 'string') {
      return content ? written(value) : value
    }
    if (typeof value !== 'object' || value === null || depth >= MAX_DEPTH) {
      return value
    }
    if (Array.isArray(value)) {
      return value.map((item) => walk(item, content, depth + 1))
    }
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        key === 'preamble' && typeof item === 'string'
          ? briefAsWritten(item)
          : walk(item, CONTENT_FIELD.test(key), depth + 1)
      ])
    )
  }
  return isApimesForkActive() && /orca/i.test(JSON.stringify(result) ?? '')
    ? walk(result, false, 0)
    : result
}

/** One line of someone's words, for output that is not built from a result. */
export const asWritten = (text: string): string =>
  applyApimesBrand(text) === text ? text : verbatim(text)
