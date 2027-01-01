/** An HTML file sent in a chat, run as its author wrote it: a visual's containment without its theme, sizing or messages. */
import { NATIVE_CHAT_PAGE_CSP, NATIVE_CHAT_PAGE_HOST_CSP } from './native-chat-visual-csp'
import { NATIVE_CHAT_VISUAL_STORAGE_SCRIPT } from './native-chat-visual-storage'
import {
  NATIVE_CHAT_VISUAL_CONTAINMENT_SCRIPT,
  NATIVE_CHAT_VISUAL_FRAME_NAME_PREFIX,
  newNativeChatVisualChannel
} from './native-chat-visual-shell'

const PAGE_SCRIPT = `${NATIVE_CHAT_VISUAL_STORAGE_SCRIPT}(function () {
'use strict'
var C = {}
function send() {}
if (document.currentScript) document.currentScript.remove()
${NATIVE_CHAT_VISUAL_CONTAINMENT_SCRIPT}})()`

const DENIED_FEATURES = [
  'camera',
  'microphone',
  'geolocation',
  'display-capture',
  'clipboard-read',
  'clipboard-write'
]
  .map((feature) => `${feature} 'none'`)
  .join('; ')

/** The page with its policy parsed first. The head stays open, so the page's own tags and doctype mode apply. */
export function buildNativeChatPageDocument(html: string): string {
  const doctype = /^\uFEFF?\s*(?:<!--[\s\S]*?-->\s*)*<!doctype\s/i.test(html)
    ? '<!doctype html>'
    : ''
  return `${doctype}<meta charset="utf-8"><base href="about:srcdoc"><meta http-equiv="Content-Security-Policy" content="${NATIVE_CHAT_PAGE_CSP}"><script>${PAGE_SCRIPT}</script>${html}`
}

function attribute(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('"', '&quot;')
}

/**
 * A script-free document that holds the page in a second sandboxed frame. Its policy, which the page
 * can't reach, also refuses navigation where no main process guards it (the web version).
 */
export function buildNativeChatPageHost(html: string, title: string): string {
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${NATIVE_CHAT_PAGE_HOST_CSP}"><style>html,body{margin:0;height:100%;overflow:hidden}iframe{display:block;border:0;width:100%;height:100%;background:#fff}</style></head><body><iframe name="${NATIVE_CHAT_VISUAL_FRAME_NAME_PREFIX}${newNativeChatVisualChannel()}" title="${attribute(title)}" sandbox="allow-scripts" referrerpolicy="no-referrer" allow="${DENIED_FEATURES}" srcdoc="${attribute(buildNativeChatPageDocument(html))}"></iframe></body></html>`
}

const EXTERNAL_URL = /^\s*(?!data:|blob:|about:|javascript:|#)\S/i
const EXTERNAL_CSS = /@import\b|url\(\s*["']?\s*(?!["']?\s*(?:data:|blob:|#))[^\s"')]/i
const LOADING_LINK = /\b(?:stylesheet|icon|preload|modulepreload|manifest)\b/i

/** Whether a parsed page names images, styles, scripts or other files outside itself. */
export function pageUsesOutsideFiles(page: Document): boolean {
  const isOutside = (value: string | null): boolean => value !== null && EXTERNAL_URL.test(value)
  for (const element of page.querySelectorAll('[src], [srcset], [poster], link, image, use')) {
    const loadsLink =
      element.localName !== 'link' || LOADING_LINK.test(element.getAttribute('rel') ?? '')
    const href = element.getAttribute('href') ?? element.getAttribute('xlink:href')
    const values = ['src', 'srcset', 'poster'].map((name) => element.getAttribute(name))
    if (values.some(isOutside) || (loadsLink && isOutside(href))) {
      return true
    }
  }
  return (
    Array.from(page.querySelectorAll('style')).some((style) =>
      EXTERNAL_CSS.test(style.textContent ?? '')
    ) ||
    Array.from(page.querySelectorAll('[style]')).some((element) =>
      EXTERNAL_CSS.test(element.getAttribute('style') ?? '')
    )
  )
}
