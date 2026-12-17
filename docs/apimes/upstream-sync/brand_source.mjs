import { readFileSync, lstatSync } from 'node:fs'
import ts from 'typescript-api'

const name = 'or' + 'ca'
const pattern = new RegExp(name, 'gi')
const safeCase = new Set([name, name.toUpperCase(), 'Or' + 'ca'])
const paths = JSON.parse(readFileSync(0, 'utf8'))
const result = Object.create(null)
for (const path of paths) {
  if (!/\.[cm]?[jt]sx?$/.test(path) || !lstatSync(path).isFile()) {
    continue
  }
  const source = readFileSync(path, 'utf8')
  if (/[\u2028\u2029\v\f]/.test(source) || !source.toLowerCase().includes(name)) {
    continue
  }
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true)
  if (file.parseDiagnostics.length) {
    continue
  }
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
  result[path] = Object.fromEntries([...lines].filter(([, kind]) => kind))
}
process.stdout.write(JSON.stringify(result))
