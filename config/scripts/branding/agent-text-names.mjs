// Text an agent, a phone notification or a chat gets has no exit that renames it: the catalog of
// app sentences (app-sentences.mjs) only renames reasons in results. So "Orca" and `orca <command>`
// here must be named where they are written, or the file must name the exit that renames them
// (agent-text-exits.json).
import { existsSync, readFileSync } from 'node:fs'
import ts from 'typescript-api'
import { trackedFiles } from './app-sentences.mjs'

const EXITS = 'config/scripts/branding/agent-text-exits.json'

const SOURCE =
  /^src\/main\/(?:acp|automations|bots|claude\/transcripts|composio|connector-cloud|external-conversations|lark|native-chat|notifications|runtime\/(?:agent-session|orchestration|push|rpc\/methods\/orchestration)|telegram)\/.*\.ts$|^src\/shared\/(?:agent-session|automations|bots|connectors|native-chat|notifications|orchestration)\/.*\.ts$|^src\/shared\/(?:bot|connector)-[\w-]+\.ts$/
// A bracket line ("[Orca: …", "[Orca sent …") is only ever written for an agent or its terminal.
const ANYWHERE = /^src\/(?:main|shared)\/.*\.ts$/
const TEST =
  /\.(?:test|test-support|test-fixtures?|fixture|spec|generated)\.|-test-|test-harness|\/testing\/|-eval\/|__fixtures__|^src\/shared\/(?:branding|i18n)\//
const NAME = /\bOrca\b|\bORCA\b(?!-)|(?:^|[\s`'"(])orca (?=[a-z<-]|$)/
const LABEL = /\[Orca\b/i
const NAMED_BY =
  /^(?:applyApimes\w+|agentText|appMailInOwnName|brandAppSentences|eitherAppName(?:End)?|startsWithEitherName|cliCommandName|orca(?:MarkerText|FileName|HeaderName)|verbatim)$/
// Results' reasons and errors are renamed on their way out; logs are read by no one in the app.
const OWN_EXIT = /(?:^|\.)(?:t|translate|translateMain|log|debug|info|warn|error)$|^console\./
const REASON_FIELD =
  /^(?:error|lastError|lastFailure|failureReason|reasons?|detail|details|cause|refusal|warnings?|message|nextSteps?|next|hint|guidance|notes|summary)$/

const callee = (node) => node.getText().split('.').pop()

function renamed(node) {
  for (let at = node, parent = node.parent; parent; at = parent, parent = parent.parent) {
    if (ts.isTaggedTemplateExpression(parent) && NAMED_BY.test(callee(parent.tag))) {
      return true
    }
    if (
      ts.isCallExpression(parent) &&
      at !== parent.expression &&
      (NAMED_BY.test(callee(parent.expression)) || OWN_EXIT.test(parent.expression.getText()))
    ) {
      return true
    }
    if (ts.isNewExpression(parent) && /Error$|^RegExp$/.test(callee(parent.expression))) {
      return true
    }
    if (ts.isPropertyAssignment(parent) && REASON_FIELD.test(parent.name.getText())) {
      return true
    }
    if (
      ts.isImportDeclaration(parent) ||
      ts.isExportDeclaration(parent) ||
      ts.isTypeNode(parent) ||
      ts.isCaseClause(parent) ||
      // `${agentText`…`}` is named by its own tag, not by a template around it.
      (ts.isTemplateSpan(parent) && ts.isTaggedTemplateExpression(parent.parent.parent))
    ) {
      return !ts.isTemplateSpan(parent)
    }
    if (ts.isFunctionLike(parent)) {
      return false
    }
  }
  return false
}

/** A constant is fine when everything this file does with it is; one other files read is not. */
function constantRenamed(node, tree) {
  let at = node.parent
  while (at && !ts.isVariableDeclaration(at) && !ts.isFunctionLike(at)) {
    at = at.parent
  }
  if (!at || !ts.isVariableDeclaration(at) || !ts.isIdentifier(at.name)) {
    return false
  }
  const name = at.name
  if (at.parent.parent.modifiers?.some((one) => one.kind === ts.SyntaxKind.ExportKeyword)) {
    return false
  }
  const uses = []
  const visit = (child) => {
    if (ts.isIdentifier(child) && child.text === name.text && child !== name) {
      uses.push(child)
    }
    ts.forEachChild(child, visit)
  }
  visit(tree)
  return uses.length > 0 && uses.every(renamed)
}

/** Each unnamed "Orca" in `source`: its line and text. */
export function unnamedAgentText(file, source) {
  const everything = SOURCE.test(file)
  if (TEST.test(file) || !(everything || ANYWHERE.test(file)) || !/orca/i.test(source)) {
    return []
  }
  const pattern = everything ? NAME : LABEL
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true)
  const found = []
  const add = (node, parts) => {
    const text = parts.join('{{}}')
    if (
      parts.some((part) => pattern.test(part)) &&
      !renamed(node) &&
      !constantRenamed(node, tree)
    ) {
      found.push({ line: tree.getLineAndCharacterOfPosition(node.getStart()).line + 1, text })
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

/** agentText`…` literals with a raw non-ASCII character. Bundlers cannot escape a tagged template, and
 *  one such character doubles the memory of the server bundle or a boot chunk, so both builds fail. */
export function rawAgentTextCharacters(file, source) {
  if (!source.includes('agentText`')) {
    return []
  }
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true)
  const found = []
  const visit = (node) => {
    if (ts.isTaggedTemplateExpression(node) && node.tag.getText() === 'agentText') {
      const { template } = node
      const literals = ts.isTemplateExpression(template)
        ? [template.head, ...template.templateSpans.map((span) => span.literal)]
        : [template]
      for (const literal of literals) {
        const raw = /[^\0-\x7f]/.exec(literal.getText())
        if (raw) {
          const at = literal.getStart() + raw.index
          const code = raw[0].charCodeAt(0).toString(16).padStart(4, '0')
          found.push({
            line: tree.getLineAndCharacterOfPosition(at).line + 1,
            text: `write ${raw[0]} as \\u${code} in agentText`
          })
        }
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(tree)
  return found
}

/** [file, line, text] of text no exit renames, and listed files that no longer need their exit. */
function agentTextFindings(files) {
  const listed = new Set(Object.values(JSON.parse(readFileSync(EXITS, 'utf8'))).flat())
  const unused = new Set(listed)
  const findings = []
  for (const file of files) {
    if (!ANYWHERE.test(file) || !existsSync(file)) {
      continue
    }
    const found = unnamedAgentText(file, readFileSync(file, 'utf8'))
    if (found.length > 0) {
      unused.delete(file)
    }
    if (!listed.has(file)) {
      findings.push(...found.map(({ line, text }) => [file, line, text]))
    }
  }
  return [...findings, ...[...unused].map((file) => [EXITS, 0, `no longer needed: ${file}`])]
}

/** Prints each finding, and how to fix it; returns how many. */
export function reportAgentText() {
  const files = trackedFiles()
  const raw = files
    .filter((file) => /^(?:src|mobile)\/.*\.tsx?$/.test(file) && existsSync(file))
    .flatMap((file) =>
      rawAgentTextCharacters(file, readFileSync(file, 'utf8')).map((at) => ({ file, ...at }))
    )
  for (const { file, line, text } of raw) {
    console.error(file, line, `bundlers cannot escape a tagged template: ${text}`)
  }
  const findings = agentTextFindings(files)
  for (const [file, line, text] of findings) {
    console.error(file, line, `agent, chat or notification text: ${text.slice(0, 130)}`)
  }
  if (findings.length > 0) {
    console.error(
      `Write it with agentText\`…\` or applyApimesAgentBrand(). If a later step renames it, list the file in ${EXITS} under that step.`
    )
  }
  return raw.length + findings.length
}
