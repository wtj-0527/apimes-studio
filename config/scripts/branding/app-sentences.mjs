// The app's own "Orca" sentences in main-process and shared code, as the fixed text between their
// variables. apimes-app-sentences.ts renames exactly these in results sent to a window or a phone,
// so people's and agents' words stay as written. Run with --write after an upstream sync.
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import ts from 'typescript-api'

export const CATALOG = 'src/shared/branding/apimes-app-sentences.json'

const BRAND = /\bOrca\b/
const SOURCE = /^src\/(?:main|shared)\/.*\.ts$/
const PHONE_SOURCE = /^mobile\/(?:src|app)\/.*\.tsx?$/
// bot-connector-offer-thread-note.ts: a line the agent copies word for word, which a connector cloud
// matches to add its link; only that cloud may rename it.
const NOT_PRODUCT =
  /\/bot-connector-offer-thread-note\.ts$|\.(?:test|test-support|test-fixtures?|fixture|spec|generated)\.|-test-|test-harness|\/testing\/|__fixtures__|^src\/shared\/(?:plugins|branding|feature-education)\//
// Copy with an exit of its own: i18n, an explicit rebrand, or a log no person reads in the app.
const OWN_EXIT =
  /(?:^|\.)(?:t|translate|translateMain|applyApimes\w+|pluginFieldDoc|appMailInOwnName|eitherAppName|log|debug|info|warn)$|^console\./
const HOLE = '{{}}'
const DOC_FIELD = /^(?:notes|summary)$|_NOTES$/

// A shorter piece could be anyone's words: it is renamed only inside its whole sentence.
const distinctive = (text) => (text.match(/[A-Za-z][\w'’-]*/g) ?? []).length >= 4
// Names, paths, headers, script text and the `[Orca: …]` markers readers match are not sentences.
const machineText = (text) => !/\s/.test(text.trim()) || /\[Orca\b|\n|^\/\/|X-Orca-/.test(text)
// Fields apimes-app-sentences.ts renames; a sentence there it cannot recognise needs applyApimesBrand.
const REASON_FIELD =
  /^(?:error|lastError|lastFailure|failureReason|reasons?|detail|cause|refusal|warnings?|message|nextSteps?|next)$/

function ownExit(node) {
  for (let at = node.parent; at; at = at.parent) {
    if (ts.isCallExpression(at) && OWN_EXIT.test(at.expression.getText())) {
      return true
    }
    if (ts.isTaggedTemplateExpression(at) && at.tag.getText() === 'agentText') {
      return true
    }
    if (
      (ts.isPropertyAssignment(at) || ts.isVariableDeclaration(at)) &&
      DOC_FIELD.test(at.name.getText())
    ) {
      return true
    }
    if (ts.isFunctionLike(at) || ts.isImportDeclaration(at) || ts.isTypeNode(at)) {
      return ts.isImportDeclaration(at) || ts.isTypeNode(at)
    }
  }
  return false
}

// The phone's own code has no exit that renames it: only an earlier host's sentence it matches, the
// upstream-mode label and font family names may stay.
const PHONE_EXEMPT =
  /\/(?:host-copy-text|mobile-connection-path-label)\.ts$|\/terminal\/preferences\/terminal-font-style\.ts$|\/host-bridge\/message-bridge\.ts$/

// Telegram, Feishu / Lark and iMessage read these files' words straight from here: no exit renames
// them, so each needs applyApimesBrand(). The exempt ones answer the agent, whose results are renamed.
const CHAT_APP_SOURCE =
  /^src\/main\/(?:telegram|lark|imessage|local-connectors|external-conversations)\/|^src\/main\/connector-cloud\/connector-(?:snapshot|reply-outcome-sentence)\.ts$|^src\/shared\/connectors\/connector-failure-copy\.ts$/
const CHAT_APP_EXEMPT =
  /-action-[\w-]+\.ts$|\/lark-(?:mentions|merge-forward|app-runtime-states)\.ts$/
// Its only reader, lark-card-words.ts, renames every word.
const LARK_WORD_TABLE = 'src/main/lark/lark-card-word-table.json'

/** Whether a chat app shows this file's own words with no exit in between. */
export const chatAppSource = (file) => CHAT_APP_SOURCE.test(file) && !CHAT_APP_EXEMPT.test(file)

/** Each "Orca" text in `source`: its line, its whole form with `{{}}` for variables, its fixed pieces. */
export function appSentences(file, source) {
  if (!BRAND.test(source)) {
    return []
  }
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true)
  const found = []
  const add = (node, parts) => {
    const pieces = parts.filter((part) => BRAND.test(part))
    if (pieces.length > 0 && !ownExit(node)) {
      const line = tree.getLineAndCharacterOfPosition(node.getStart()).line + 1
      const owner = node.parent
      const name = ts.isVariableDeclaration(owner) ? owner.name.getText() : ''
      const field = ts.isPropertyAssignment(node.parent) ? node.parent.name.getText() : ''
      found.push({ line, whole: parts.join(HOLE), pieces, name, reason: REASON_FIELD.test(field) })
    }
  }
  const visit = (node) => {
    if (ts.isStringLiteralLike(node)) {
      add(node, [node.text])
    } else if (ts.isTemplateExpression(node)) {
      add(node, [node.head.text, ...node.templateSpans.map((span) => span.literal.text)])
    }
    ts.forEachChild(node, visit)
  }
  visit(tree)
  return found
}

const shape = (text) =>
  text
    .replace(/\{\{.*?\}\}/g, HOLE)
    .replace(/\.$/, '')
    .trim()

/** Copy a window or phone looks up by its exact English to translate: it must arrive unchanged. */
function translatedShapes(files) {
  const shapes = new Set()
  const walk = (value) => {
    if (typeof value === 'string') {
      shapes.add(shape(value))
    } else {
      Object.values(value ?? {}).forEach(walk)
    }
  }
  for (const file of files) {
    if (/\/i18n\/(?:locales\/en|en-runtime-required)\.json$/.test(file)) {
      walk(JSON.parse(readFileSync(file, 'utf8')))
    }
  }
  return shapes
}

/** Constants a window or phone compares a host's text with; renamed, older clients would miss them. */
function comparedConstants() {
  const uses = execFileSync(
    'git',
    [
      'grep',
      '-hoE',
      '--untracked',
      '([=!]==|case|includes\\(|startsWith\\() *[A-Z][A-Z0-9]*_[A-Z0-9_]+',
      '--',
      'src/renderer',
      'src/shared',
      'mobile/src',
      'mobile/app'
    ],
    { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }
  )
  return new Set(uses.match(/[A-Z][A-Z0-9]*_[A-Z0-9_]+/g))
}

export function trackedFiles() {
  return execFileSync('git', ['ls-files', '-co', '--exclude-standard', '-z'], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024
  })
    .split('\0')
    .filter(Boolean)
}

/** The catalog entries one text needs: its telling pieces, else its whole sentence; null if too vague. */
export function catalogEntries({ whole, pieces }) {
  // The bare name beside a variable (`Orca: {{}}`) is copy; alone it is a name some code compares.
  const product = pieces.filter(
    (piece) =>
      !machineText(piece) || (piece !== whole && /^\W*Orca\W*$/.test(piece) && !/[\n[]/.test(piece))
  )
  if (product.every(distinctive)) {
    return product
  }
  return whole.includes(HOLE) && !distinctive(whole) ? null : [whole]
}

/** What the catalog must hold, each with where it was first written, and the reasons it cannot. */
export function collectAppSentences(files = trackedFiles()) {
  const translated = translatedShapes(files)
  const compared = comparedConstants()
  const sentences = new Map()
  const vague = []
  for (const file of files) {
    if (file.endsWith('.json') && chatAppSource(file) && file !== LARK_WORD_TABLE) {
      const lines = readFileSync(file, 'utf8').split('\n')
      lines.forEach((text, at) => BRAND.test(text) && vague.push({ file, line: at + 1, text }))
    }
    const phone = PHONE_SOURCE.test(file) && !PHONE_EXEMPT.test(file)
    const chatApp = chatAppSource(file)
    if (!(phone || SOURCE.test(file)) || NOT_PRODUCT.test(file)) {
      continue
    }
    for (const found of appSentences(file, readFileSync(file, 'utf8'))) {
      if (translated.has(shape(found.whole)) || compared.has(found.name)) {
        continue
      }
      if (phone || chatApp) {
        vague.push({ file, line: found.line, text: found.whole })
        continue
      }
      const entries = catalogEntries(found)
      if (!entries && found.reason) {
        vague.push({ file, line: found.line, text: found.whole })
      }
      for (const entry of entries ?? []) {
        if (!sentences.has(entry)) {
          sentences.set(entry, { file, line: found.line })
        }
      }
    }
  }
  return { sentences, vague }
}

/** Sentences the catalog lacks: shown to people, they would still say "Orca". */
export function missingAppSentences(sentences, catalog) {
  const known = new Set(catalog)
  return [...sentences].filter(([text]) => !known.has(text)).map(([text, at]) => ({ text, ...at }))
}

export function readCatalog() {
  try {
    return JSON.parse(readFileSync(CATALOG, 'utf8'))
  } catch (error) {
    if (error.code === 'ENOENT') {
      return []
    }
    throw error
  }
}

/** Every sentence that would reach a person as "Orca": [file, line, text]. */
export function appSentenceFindings(files = trackedFiles()) {
  const { sentences, vague } = collectAppSentences(files)
  return [...missingAppSentences(sentences, readCatalog()), ...vague].map(
    ({ file, line, text }) => [file, line, text]
  )
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.includes('--write')) {
    // Kept even when upstream rewords them: saved records and older computers still send them.
    const all = [...new Set([...readCatalog(), ...collectAppSentences().sentences.keys()])].sort()
    writeFileSync(CATALOG, `${JSON.stringify(all, null, 2)}\n`)
    console.log({ sentences: all.length })
  }
  const findings = appSentenceFindings()
  findings.forEach(([file, line, text]) => console.error(`${file}:${line} ${text}`))
  process.exitCode = findings.length > 0 ? 1 : 0
}
