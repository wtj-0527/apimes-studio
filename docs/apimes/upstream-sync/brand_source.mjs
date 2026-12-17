import { readFileSync, lstatSync } from 'node:fs'
import ts from 'typescript-api'

const name = String.fromCharCode(111, 114, 99, 97)
const pattern = new RegExp(name, 'gi')
const safeCase = new Set([name, name.toUpperCase(), name[0].toUpperCase() + name.slice(1)])
// Resolve only literal fragments. Never evaluate repository code or interpolate user data.
function assembledLines(file) {
  const lines = new Set()
  const bindings = new Map()
  function visit(node) {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.initializer &&
      node.parent.flags & ts.NodeFlags.Const
    ) {
      bindings.set(node.name.text, bindings.has(node.name.text) ? null : node.initializer)
    }
    ts.forEachChild(node, visit)
  }
  visit(file)
  function value(node, depth = 0) {
    if (!node || depth > 8) {
      return '\0'
    }
    const child = (n) => value(n, depth + 1)
    if (ts.isStringLiteralLike(node)) {
      return node.text
    }
    if (ts.isIdentifier(node)) {
      return child(bindings.get(node.text))
    }
    if (ts.isParenthesizedExpression(node)) {
      return child(node.expression)
    }
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
      return child(node.left) + child(node.right)
    }
    if (ts.isTemplateExpression(node)) {
      return (
        node.head.text +
        node.templateSpans.map((span) => child(span.expression) + span.literal.text).join('')
      )
    }
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === 'join' &&
      ts.isArrayLiteralExpression(node.expression.expression) &&
      child(node.arguments[0]) === ''
    ) {
      return node.expression.expression.elements.map(child).join('')
    }
    return '\0'
  }
  function check(node) {
    if (
      ts.isBinaryExpression(node) ||
      ts.isTemplateExpression(node) ||
      ts.isCallExpression(node) ||
      ts.isStringLiteralLike(node)
    ) {
      const raw = node.getText(file)
      if (!raw.toLowerCase().includes(name) && value(node).toLowerCase().includes(name)) {
        lines.add(file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1)
      }
    }
    ts.forEachChild(node, check)
  }
  check(file)
  return [...lines]
}

const paths = JSON.parse(readFileSync(0, 'utf8'))
const result = Object.create(null)
for (const path of paths) {
  if (!/\.[cm]?[jt]sx?$/.test(path) || !lstatSync(path).isFile()) {
    continue
  }
  const source = readFileSync(path, 'utf8')
  if (/[\u2028\u2029\v\f]/.test(source)) {
    continue
  }
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true)
  if (file.parseDiagnostics.length) {
    continue
  }
  const assembled = assembledLines(file)
  const lines = new Map()
  for (const match of source.matchAll(pattern)) {
    const offset = match.index
    const line = file.getLineAndCharacterOfPosition(offset).line + 1
    const token = ts.getTokenAtPosition(file, offset)
    let kind = null
    if (safeCase.has(match[0])) {
      if (
        ts.isIdentifier(token) &&
        token.getStart(file) <= offset &&
        token.text.length > name.length &&
        !ts.isJsxAttribute(token.parent) &&
        !ts.isJsxNamespacedName(token.parent)
      ) {
        kind = 'identifier'
      } else if (
        ts.isStringLiteral(token) &&
        token.getStart(file) <= offset &&
        (ts.isImportDeclaration(token.parent) || ts.isExportDeclaration(token.parent)) &&
        token.parent.moduleSpecifier === token &&
        /^(?:\.\.?\/|@)[\w./-]+$/.test(token.text)
      ) {
        kind = 'module-specifier'
      } else if (offset < token.getStart(file) && ts.isInComment(file, offset)) {
        kind = 'source-comment'
      }
    }
    if (!lines.has(line) || lines.get(line) !== kind) {
      lines.set(line, lines.has(line) ? null : kind)
    }
  }
  if (assembled.length) {
    result[path] = { assembled }
  }
  if (lines.size) {
    result[path] = { assembled, ...Object.fromEntries([...lines].filter(([, kind]) => kind)) }
  }
}
process.stdout.write(JSON.stringify(result))
