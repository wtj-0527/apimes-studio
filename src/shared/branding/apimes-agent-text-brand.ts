// Text Orca hands an agent mixes its own lines ("[Orca: ...]", `orca bot ...`) with other people's
// words, fenced by fenceQuotedText. Only Orca's own lines are rebranded: a quote stays as written.
import { applyApimesAgentBrand } from './apimes-brand'
import { isApimesForkActive } from './apimes-fork-mode'

const FENCE_OPEN = /^<{3,}$/

/** applyApimesAgentBrand outside fenceQuotedText fences; fenced text is left word for word. */
export function applyApimesAgentBrandOutsideQuotes(text: string): string {
  if (!isApimesForkActive() || !/orca|[\uFDD0\uFDD1]/i.test(text)) {
    return text
  }
  const lines = text.split('\n')
  const out: string[] = []
  let own: string[] = []
  const flush = () => {
    if (own.length > 0) {
      out.push(applyApimesAgentBrand(own.join('\n')))
      own = []
    }
  }
  for (let at = 0; at < lines.length; at += 1) {
    const line = lines[at] ?? ''
    const close = FENCE_OPEN.test(line) ? lines.indexOf('>'.repeat(line.length), at + 1) : -1
    if (close === -1) {
      own.push(line)
      continue
    }
    flush()
    out.push(...lines.slice(at, close + 1))
    at = close
  }
  flush()
  return out.join('\n')
}
