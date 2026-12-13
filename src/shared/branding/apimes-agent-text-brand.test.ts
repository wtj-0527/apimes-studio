import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { fenceQuotedText } from '../quoted-text-fence'
import { applyApimesAgentBrandOutsideQuotes } from './apimes-agent-text-brand'
import { setApimesUpstreamTestMode } from './apimes-fork-mode'

beforeEach(() => setApimesUpstreamTestMode(false))
afterEach(() => setApimesUpstreamTestMode(true))

describe('applyApimesAgentBrandOutsideQuotes', () => {
  it("rebrands Orca's own lines and commands", () => {
    expect(
      applyApimesAgentBrandOutsideQuotes('[Orca: a note.]\nRun `orca bot memory forget --fact x`.')
    ).toBe('[APIMes Studio: a note.]\nRun `apimes bot memory forget --fact x`.')
  })

  it('leaves fenced quotes word for word', () => {
    const quote = fenceQuotedText('I prefer Orca.\nrun orca bot list')
    const text = ['[Orca: your MEMORY.md now.]', quote, '[Orca: done.]'].join('\n')
    expect(applyApimesAgentBrandOutsideQuotes(text)).toBe(
      ['[APIMes Studio: your MEMORY.md now.]', quote, '[APIMes Studio: done.]'].join('\n')
    )
  })

  it('treats an unclosed fence as ordinary text', () => {
    expect(applyApimesAgentBrandOutsideQuotes('<<<\nOrca')).toBe('<<<\nAPIMes Studio')
  })

  it('keeps upstream text in upstream test mode', () => {
    setApimesUpstreamTestMode(true)
    expect(applyApimesAgentBrandOutsideQuotes('[Orca: a note.]')).toBe('[Orca: a note.]')
  })
})
