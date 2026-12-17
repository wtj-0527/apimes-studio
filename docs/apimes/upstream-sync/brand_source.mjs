import { readFileSync, lstatSync } from 'node:fs'
import { visit } from 'jsonc-parser'
import ts from 'typescript-api'
import { tsImport } from 'tsx/esm/api'

const { withInvokedCliCommand } = await tsImport(
  '../../../src/cli/orchestration/recovery/runtime-compatibility.ts',
  import.meta.url
)

const name = String.fromCharCode(111, 114, 99, 97)
const pattern = new RegExp(name, 'gi')
const safeCase = new Set([name, name.toUpperCase(), name[0].toUpperCase() + name.slice(1)])
function cliUsage(token, file) {
  if (!ts.isStringLiteral(token) || !token.text.startsWith(`${name} `)) {
    return false
  }
  const field = token.parent
  if (!ts.isPropertyAssignment(field) || field.name.getText(file) !== 'usage') {
    return false
  }
  const object = field.parent
  if (!ts.isObjectLiteralExpression(object) || !ts.isArrayLiteralExpression(object.parent)) {
    return false
  }
  const path = object.properties.find(
    (p) => ts.isPropertyAssignment(p) && p.name.getText(file) === 'path'
  )
  if (!path || !ts.isArrayLiteralExpression(path.initializer)) {
    return false
  }
  const parts = path.initializer.elements
  if (
    !parts.length ||
    !parts.every((part) => ts.isStringLiteral(part) && /^[a-z0-9-]+$/.test(part.text))
  ) {
    return false
  }
  const command = [name, ...parts.map((part) => part.text)].join(' ')
  return (
    (token.text === command || token.text.startsWith(`${command} `)) &&
    !token.text.slice(command.length).toLowerCase().includes(name) &&
    withInvokedCliCommand(token.text) === `apimes${token.text.slice(name.length)}`
  )
}

function fixtureKind(token, file) {
  if (!/\.(?:test|spec)\.[cm]?[jt]sx?$/.test(file.fileName)) {
    return null
  }
  const parent = token.parent
  if (!ts.isStringLiteralLike(token)) {
    return null
  }
  if (ts.isCallExpression(parent) && parent.arguments[0] === token) {
    if (
      /^vi\.(?:mock|doMock|unmock|importActual)$/.test(parent.expression.getText(file)) &&
      /^(?:\.\.?\/|@)[\w./-]+$/.test(token.text)
    ) {
      return 'module-specifier'
    }
  }
  if (
    ts.isPropertyAssignment(parent) &&
    parent.initializer === token &&
    /^(?:from|to|rootSession|identity)$/.test(parent.name.getText(file)) &&
    new RegExp(`^${name}_session_id:[\\w-]+$`).test(token.text)
  ) {
    return 'test-fixture'
  }
  if (
    ts.isCallExpression(parent) &&
    parent.arguments[1] === token &&
    /^(?:path\.)?join$/.test(parent.expression.getText(file)) &&
    /^(?:os\.)?tmpdir\(\)$/.test(parent.arguments[0].getText(file)) &&
    ts.isCallExpression(parent.parent) &&
    /^(?:fs\.)?mkdtemp(?:Sync)?$/.test(parent.parent.expression.getText(file)) &&
    new RegExp(`^${name}[a-z0-9-]*-$`).test(token.text)
  ) {
    return 'test-fixture'
  }
  return null
}

// Resolve only literal fragments. Never evaluate repository code or interpolate user data.
function assembledLines(file) {
  const lines = new Set()
  const inherited = new Set()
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
        const line = file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1
        const fragments = ts.isTemplateExpression(node)
          ? node.templateSpans.map((span) => span.expression)
          : ts.isBinaryExpression(node)
            ? [node.left, node.right]
            : ts.isCallExpression(node) &&
                ts.isPropertyAccessExpression(node.expression) &&
                ts.isArrayLiteralExpression(node.expression.expression)
              ? node.expression.expression.elements
              : []
        if (fragments.some((fragment) => value(fragment).toLowerCase().includes(name))) {
          inherited.add(line)
        } else {
          lines.add(line)
        }
      }
    }
    ts.forEachChild(node, check)
  }
  check(file)
  return { assembled: [...lines], inherited: [...inherited].filter((line) => !lines.has(line)) }
}

const shellTemplates = new Map([
  [
    'src/main/pty/shell-startup/bash-prompt-command-composition.ts',
    'BASH_PROMPT_COMMAND_COMPOSITION_BLOCK'
  ],
  [
    'src/main/providers/local-pty/local-pty-shell-ready-bash-rcfile.ts',
    'getBashShellReadyRcfileContent'
  ],
  [
    'src/main/daemon/shell-readiness/daemon-bash-shell-ready-rcfile.ts',
    'getDaemonBashShellReadyRcfileContent'
  ]
])
const privateVariable = `__${name}_[a-z][a-z0-9_]*`
const shellDeclaration = new RegExp(
  `^(?:${privateVariable}\\(\\) \\{|(?:local(?: -a)?|unset(?: -f)?) (?:${
    privateVariable
  }(?:="(?:\\$[0-9]|)")?)(?: ${privateVariable})*|${privateVariable}=(?:[01]|""))$`
)
function shellLocal(token, file, path, line, offset) {
  const expected = shellTemplates.get(path)
  if (!expected || token.getStart(file) > offset || !ts.isTemplateLiteralToken(token)) {
    return false
  }
  const template = ts.isNoSubstitutionTemplateLiteral(token)
    ? token
    : ts.isTemplateHead(token)
      ? token.parent
      : token.parent.parent
  const owner = template.parent
  if (
    (ts.isVariableDeclaration(owner) &&
      owner.initializer === template &&
      owner.name.getText(file) === expected) ||
    (ts.isReturnStatement(owner) &&
      ts.isBlock(owner.parent) &&
      ts.isFunctionDeclaration(owner.parent.parent) &&
      owner.parent.parent.name?.text === expected)
  ) {
    const start = file.getLineStarts()[line - 1]
    return shellDeclaration.test(file.text.slice(start, file.getLineStarts()[line]).trim())
  }
  return false
}

function upstreamEvidence(source) {
  const lines = source.split(/\r?\n/)
  const evidence = {}
  const url = new RegExp(
    `^https://github\\.com/stablyai/${name}/(?:issues/[1-9]\\d*(?:#issuecomment-\\d+)?|pull/[1-9]\\d*|actions/runs/[1-9]\\d*)$`
  )
  let invalid = false
  visit(
    source,
    {
      onError() {
        invalid = true
      },
      onLiteralValue(value, offset, length, line, column, getPath) {
        const path = getPath()
        if (
          path.length !== 4 ||
          path[0] !== 'gates' ||
          !Number.isInteger(path[1]) ||
          path[2] !== 'motivatingLinks' ||
          !Number.isInteger(path[3]) ||
          !url.test(value)
        ) {
          return
        }
        const text = lines[line]?.trim().replace(/,$/, '')
        if (
          text === JSON.stringify(value) ||
          text === `"motivatingLinks": [${JSON.stringify(value)}]`
        ) {
          evidence[line + 1] = 'upstream-evidence'
        }
      }
    },
    { allowTrailingComma: true }
  )
  return invalid ? {} : evidence
}

const paths = JSON.parse(readFileSync(0, 'utf8'))
const result = Object.create(null)
for (const path of paths) {
  if (path === 'config/reliability-gates.jsonc' && lstatSync(path).isFile()) {
    result[path] = upstreamEvidence(readFileSync(path, 'utf8'))
    continue
  }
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
  const { assembled, inherited } = assembledLines(file)
  const lines = new Map()
  for (const match of source.matchAll(pattern)) {
    const offset = match.index
    const line = file.getLineAndCharacterOfPosition(offset).line + 1
    const token = ts.getTokenAtPosition(file, offset)
    let kind = null
    if (shellLocal(token, file, path, line, offset)) {
      kind = 'shell-local'
    } else if (safeCase.has(match[0])) {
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
      } else {
        kind =
          /^src\/cli\/specs\/[\w/-]+\.ts$/.test(path) && cliUsage(token, file)
            ? 'cli-usage'
            : fixtureKind(token, file)
      }
    }
    if (!lines.has(line) || lines.get(line) !== kind) {
      lines.set(line, lines.has(line) ? null : kind)
    }
  }
  if (assembled.length || inherited.length || lines.size) {
    result[path] = {
      assembled,
      inherited,
      ...Object.fromEntries([...lines].filter(([, kind]) => kind))
    }
  }
}
process.stdout.write(JSON.stringify(result))
