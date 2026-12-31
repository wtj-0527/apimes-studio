import { diffArrays } from 'diff'

type Hunk = { start: number; end: number; lines: string[] }

// Past this many changed lines the two texts are different documents, and a person decides.
const MAX_CHANGED_LINES = 4000

const linesOf = (text: string): string[] => text.split(/(?<=\n)/)

function hunksOf(base: string[], next: string[]): Hunk[] | null {
  const parts = diffArrays(base, next, { maxEditLength: MAX_CHANGED_LINES })
  if (!parts) {
    return null
  }
  const hunks: Hunk[] = []
  let at = 0
  let open: Hunk | null = null
  for (const part of parts) {
    if (!part.added && !part.removed) {
      at += part.value.length
      open = null
      continue
    }
    if (!open) {
      open = { start: at, end: at, lines: [] }
      hunks.push(open)
    }
    if (part.removed) {
      at += part.value.length
      open.end = at
    } else {
      open.lines.push(...part.value)
    }
  }
  return hunks
}

/** Both edits of `base` in one text, or null when any of their lines touch: a person picks then. */
export function mergeChatFileText(base: string, theirs: string, mine: string): string | null {
  const baseLines = linesOf(base)
  const their = hunksOf(baseLines, linesOf(theirs))
  const my = hunksOf(baseLines, linesOf(mine))
  if (!their || !my) {
    return null
  }
  const taken = [...their]
  for (const hunk of my) {
    const near = their.filter((other) => hunk.start <= other.end && other.start <= hunk.end)
    if (near.length === 0) {
      taken.push(hunk)
      continue
    }
    const [same] = near
    // The same edit made twice counts once.
    if (
      near.length > 1 ||
      !same ||
      same.start !== hunk.start ||
      same.end !== hunk.end ||
      same.lines.join('') !== hunk.lines.join('')
    ) {
      return null
    }
  }
  taken.sort((a, b) => a.start - b.start)
  const merged: string[] = []
  let at = 0
  for (const { start, end, lines } of taken) {
    merged.push(...baseLines.slice(at, start), ...lines)
    at = end
  }
  return [...merged, ...baseLines.slice(at)].join('')
}
