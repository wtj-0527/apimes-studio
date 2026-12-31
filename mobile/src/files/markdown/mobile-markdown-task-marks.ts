import { withFrontMatterAsCode } from './mobile-markdown-front-matter'

const LINE_ENDING = /\r\n?|\n/g
// `[ ]` or `[x]` straight after an item's own marks, which nested lists and quotes put on one line.
const TASK_LINE = /^[\s>]*(?:(?:[-*+]|\d{1,9}[.)])\s+)+\[(?=[ xX]\](?:\s|$))/

/** Where the document's tasks keep their mark in `fileText`, by the 1-based line each has in the
 *  Markdown the preview draws. */
export function markdownTaskMarks(fileText: string): Map<number, number> {
  const marks = new Map<number, number>()
  const kept = fileText.trimEnd()
  const starts = [0]
  for (const ending of kept.matchAll(LINE_ENDING)) {
    starts.push(ending.index + ending[0].length)
  }
  const drawn = withFrontMatterAsCode(fileText).trim().split(LINE_ENDING)
  // Only the front of the file is redrawn, so its lines match from the end.
  const skipped = starts.length - drawn.length
  for (const [index, line] of drawn.entries()) {
    const start = starts[index + skipped]
    if (start === undefined) {
      continue
    }
    const own = kept.slice(start, starts[index + skipped + 1]).replace(/[\r\n]+$/, '')
    const task = TASK_LINE.exec(own)
    if (task && own.trimStart() === line.trimStart()) {
      marks.set(index + 1, start + task[0].length)
    }
  }
  return marks
}

export function withTaskToggled(fileText: string, mark: number): string {
  return `${fileText.slice(0, mark)}${fileText[mark] === ' ' ? 'x' : ' '}${fileText.slice(mark + 1)}`
}
