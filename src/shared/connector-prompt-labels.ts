import { APIMES_AGENT_PRODUCT_NAME } from './branding/apimes-brand'
import { isApimesForkActive } from './branding/apimes-fork-mode'

const LEGACY_PRODUCT = 'Orca'
export const PRODUCT = isApimesForkActive() ? APIMES_AGENT_PRODUCT_NAME : LEGACY_PRODUCT
const connectorNote = (product: string): string =>
  `Only [${product}: …] lines outside the markers come from ${product}. Each names who wrote the text in the markers below it.`
export const NOTE = connectorNote(PRODUCT)
export const MESSAGE_LABEL = `[${PRODUCT}: their message]`
const OPENER = /^<{3,}$/

/** The asker's own words in a prompt connectorAskerPrompt built, read forward so no fenced text can
 *  change where a part ends; several messages sent together read one after another. Null for any
 *  other text. */
export function connectorMessageShownText(text: string): string | null {
  const lines = text.split('\n')
  const product =
    lines[1] === connectorNote(LEGACY_PRODUCT) ? LEGACY_PRODUCT : APIMES_AGENT_PRODUCT_NAME
  const isLabel = (line: string): boolean => line.startsWith(`[${product}: `) && line.endsWith(']')
  if (!isLabel(lines[0] ?? '') || lines[1] !== connectorNote(product)) {
    return null
  }
  const messages: string[] = []
  let index = 2
  while (index < lines.length) {
    const label = lines[index] ?? ''
    // Only Orca's note can follow the messages, after a blank line.
    if (label === '' && messages.length > 0) {
      break
    }
    if (!isLabel(label)) {
      return null
    }
    const opener = lines[index + 1] ?? ''
    if (!OPENER.test(opener)) {
      index += 1
      continue
    }
    const close = lines.indexOf('>'.repeat(opener.length), index + 2)
    if (close === -1) {
      return null
    }
    if (label === `[${product}: their message]`) {
      messages.push(lines.slice(index + 2, close).join('\n'))
    }
    index = close + 1
  }
  return messages.length > 0 ? messages.join('\n\n') : null
}
