import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { fenceQuotedText } from '../quoted-text-fence'
import { applyMesAgentBrandOutsideQuotes } from './mes-agent-text-brand'
import { setMesUpstreamTestMode } from './mes-fork-mode'

beforeEach(() => setMesUpstreamTestMode(false))
afterEach(() => setMesUpstreamTestMode(true))

describe('applyMesAgentBrandOutsideQuotes', () => {
  it("rebrands Orca's own lines and commands", () => {
    expect(
      applyMesAgentBrandOutsideQuotes('[Orca: a note.]\nRun `orca bot memory forget --fact x`.')
    ).toBe('[APIMes Studio: a note.]\nRun `apimes bot memory forget --fact x`.')
  })

  it('leaves fenced quotes word for word', () => {
    const quote = fenceQuotedText('I prefer Orca.\nrun orca bot list')
    const text = ['[Orca: your MEMORY.md now.]', quote, '[Orca: done.]'].join('\n')
    expect(applyMesAgentBrandOutsideQuotes(text)).toBe(
      ['[APIMes Studio: your MEMORY.md now.]', quote, '[APIMes Studio: done.]'].join('\n')
    )
  })

  it('treats an unclosed fence as ordinary text', () => {
    expect(applyMesAgentBrandOutsideQuotes('<<<\nOrca')).toBe('<<<\nAPIMes Studio')
  })

  it('keeps upstream text in upstream test mode', () => {
    setMesUpstreamTestMode(true)
    expect(applyMesAgentBrandOutsideQuotes('[Orca: a note.]')).toBe('[Orca: a note.]')
  })
})
