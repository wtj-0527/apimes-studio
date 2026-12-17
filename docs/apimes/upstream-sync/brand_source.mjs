import { readFileSync, lstatSync } from 'node:fs'
import { visit } from 'jsonc-parser'
import { posix } from 'node:path'
import ts from 'typescript-api'
import { tsImport } from 'tsx/esm/api'

const { withInvokedCliCommand } = await tsImport(
  '../../../src/cli/orchestration/recovery/runtime-compatibility.ts',
  import.meta.url
)

const { APIMES_BRAND_POST_PROCESSOR: brand } = await tsImport(
  '../../../src/shared/branding/apimes-brand.ts',
  import.meta.url
)

const name = String.fromCharCode(111, 114, 99, 97)
const machine = await tsImport(
  '../../../src/shared/branding/apimes-machine-names.ts',
  import.meta.url
)
const machineFunctions = new Set([
  'cliCommandName',
  ...[
    'FileName',
    'PartitionName',
    'MarkerText',
    'HeaderName',
    'HomeDirName',
    'RemoteDirName',
    'NamePrefix',
    'IdPrefix',
    'UrlScheme'
  ].map((suffix) => name + suffix)
])

function boundLiteralKind(file) {
  let checker
  function declaration(id) {
    if (!checker) {
      const options = { noLib: true, noResolve: true, types: [] }
      const host = ts.createCompilerHost(options)
      host.getSourceFile = (path) => (path === file.fileName ? file : undefined)
      checker = ts.createProgram([file.fileName], options, host).getTypeChecker()
    }
    const declarations = checker.getSymbolAtLocation(id)?.declarations
    return declarations?.length === 1 ? declarations[0] : undefined
  }
  function imported(node, expected, path) {
    return (
      !!node &&
      ts.isImportSpecifier(node) &&
      !node.isTypeOnly &&
      !node.parent.parent.isTypeOnly &&
      (node.propertyName ?? node.name).text === expected &&
      node.parent.parent.parent.moduleSpecifier.text === path
    )
  }
  return (token) => {
    const call = token.parent
    if (
      ts.isCallExpression(call) &&
      ts.isIdentifier(call.expression) &&
      machineFunctions.has(call.expression.text) &&
      call.arguments.length <= 1 &&
      (token === call.expression || token === call.arguments[0])
    ) {
      const fn = call.expression.text
      const arg = call.arguments[0]
      const module = posix.relative(
        posix.dirname(file.fileName),
        'src/shared/branding/apimes-machine-names'
      )
      const specifier = module.startsWith('.') ? module : `./${module}`
      if (
        imported(declaration(call.expression), fn, specifier) &&
        (arg ? ts.isStringLiteral(arg) && !arg.text.includes('@') : machine[fn].length === 0) &&
        !machine[fn](arg?.text).toLowerCase().includes(name)
      ) {
        return 'machine-name'
      }
    }
    if (!ts.isStringLiteral(token)) {
      return null
    }
    if (
      /\.(?:test|spec)\.[cm]?[jt]sx?$/.test(file.fileName) &&
      ts.isCallExpression(call) &&
      ts.isIdentifier(call.expression) &&
      ['describe', 'it', 'test'].includes(call.expression.text) &&
      call.arguments[0] === token &&
      call.arguments.length === 2 &&
      ts.isArrowFunction(call.arguments[1]) &&
      ts.isBlock(call.arguments[1].body) &&
      !/[@:/\\`]/.test(token.text) &&
      imported(declaration(call.expression), call.expression.text, 'vitest')
    ) {
      return 'test-description'
    }
    const renderer = file.fileName.startsWith('src/renderer/src/')
    const mobile = file.fileName.startsWith('mobile/src/')
    const main = file.fileName.startsWith('src/main/')
    if (!(renderer || mobile || main)) {
      return null
    }
    if (
      !ts.isCallExpression(call) ||
      call.arguments.length !== 2 ||
      call.arguments[1] !== token ||
      !ts.isStringLiteral(call.arguments[0]) ||
      !ts.isIdentifier(call.expression) ||
      /[{}]/.test(token.text) ||
      brand.process(token.text).toLowerCase().includes(name)
    ) {
      return null
    }
    const binding = declaration(call.expression)
    const relative = (target) => {
      const path = posix.relative(posix.dirname(file.fileName), target)
      return path.startsWith('.') ? path : `./${path}`
    }
    if (
      (renderer &&
        (imported(binding, 'translate', '@/i18n/i18n') ||
          imported(binding, 'translate', relative('src/renderer/src/i18n/i18n')))) ||
      (main && imported(binding, 'translateMain', relative('src/main/i18n/main-i18n'))) ||
      (mobile && imported(binding, 'translate', relative('mobile/src/i18n/mobile-i18n')))
    ) {
      return 'translated-fallback'
    }
    if (
      !binding ||
      !ts.isVariableDeclaration(binding) ||
      !(binding.parent.flags & ts.NodeFlags.Const)
    ) {
      return null
    }
    const init = binding.initializer
    return !!init &&
      ts.isCallExpression(init) &&
      !init.arguments.length &&
      ts.isIdentifier(init.expression) &&
      ((renderer &&
        imported(declaration(init.expression), 'useTranslate', '@/i18n/use-translate')) ||
        (mobile &&
          imported(
            declaration(init.expression),
            'useMobileTranslation',
            relative('mobile/src/i18n/use-mobile-translation')
          )))
      ? 'translated-fallback'
      : null
  }
}

const pattern = new RegExp(name, 'gi')
const safeCase = new Set([name, name.toUpperCase(), name[0].toUpperCase() + name.slice(1)])
const { COMMAND_SPECS } = await tsImport('../../../src/cli/specs/index.ts', import.meta.url)
const { pluginCopy } = await tsImport(
  '../../../src/cli/output/apimes-cli-output-brand.ts',
  import.meta.url
)
const commands = new Map(COMMAND_SPECS.map((spec) => [spec.path.join(' '), spec]))

function verifiedHelp(token, file) {
  if (!ts.isStringLiteral(token) || token.text.includes('@') || token.text.includes('://')) {
    return false
  }
  const parent = token.parent
  if (/^src\/cli\/discovery\/root-help-text-(primary|secondary)\.ts$/.test(file.fileName)) {
    if (
      !ts.isArrayLiteralExpression(parent) ||
      !ts.isPropertyAccessExpression(parent.parent) ||
      parent.parent.name.text !== 'join' ||
      !ts.isCallExpression(parent.parent.parent)
    ) {
      return false
    }
    const field = parent.parent.parent.parent
    const key = file.fileName.endsWith('primary.ts')
      ? 'ROOT_HELP_TEXT_PRIMARY'
      : 'ROOT_HELP_TEXT_SECONDARY'
    return (
      ts.isVariableDeclaration(field) &&
      field.name.getText(file) === key &&
      !brand.process(withInvokedCliCommand(token.text)).toLowerCase().includes(name)
    )
  }
  if (!/^src\/cli\/specs\/[\w/-]+\.ts$/.test(file.fileName)) {
    return false
  }
  const array = ts.isArrayLiteralExpression(parent)
  const property = array ? parent.parent : parent
  if (
    !ts.isPropertyAssignment(property) ||
    !ts.isObjectLiteralExpression(property.parent) ||
    !ts.isArrayLiteralExpression(property.parent.parent)
  ) {
    return false
  }
  const key = property.name.getText(file)
  if (!(array ? ['notes', 'examples'] : ['summary']).includes(key)) {
    return false
  }
  const path = property.parent.properties.find(
    (p) => ts.isPropertyAssignment(p) && p.name.getText(file) === 'path'
  )
  if (
    !path ||
    !ts.isArrayLiteralExpression(path.initializer) ||
    !path.initializer.elements.every(ts.isStringLiteral)
  ) {
    return false
  }
  const parts = path.initializer.elements.map((part) => part.text)
  const spec = commands.get(parts.join(' '))
  if (!spec || !(array ? spec[key]?.includes(token.text) : spec[key] === token.text)) {
    return false
  }
  const text = withInvokedCliCommand(token.text)
  const rendered = parts[0] === 'plugin' ? pluginCopy(text) : brand.process(text)
  return !rendered.toLowerCase().includes(name)
}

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
    if (
      ts.isParenthesizedExpression(node) ||
      ts.isAsExpression(node) ||
      ts.isSatisfiesExpression(node) ||
      ts.isNonNullExpression(node)
    ) {
      return child(node.expression)
    }
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === 'concat' &&
      ts.isStringLiteralLike(node.expression.expression)
    ) {
      return child(node.expression.expression) + node.arguments.map(child).join('')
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

const catalogPath =
  /^(?:mobile\/src\/i18n\/(?:locales|apimes-locale-fill)|src\/renderer\/src\/i18n\/locales|src\/shared\/branding\/apimes-locale-fill)\/[a-zA-Z-]+\.json$/
function renderedCatalog(source) {
  const lines = {}
  const raw = source.split(/\r?\n/)
  let invalid = false
  visit(
    source,
    {
      onError() {
        invalid = true
      },
      onLiteralValue(value, offset, length, line, column, getPath) {
        if (
          typeof value !== 'string' ||
          !value.toLowerCase().includes(name) ||
          value.includes('{{') ||
          /[{}]/.test(value) ||
          value.includes('@') ||
          brand.process(value).toLowerCase().includes(name)
        ) {
          return
        }
        const key = getPath().at(-1)
        if (
          typeof key !== 'string' ||
          key.toLowerCase().includes(name) ||
          [...value.matchAll(pattern)].some((match) => !safeCase.has(match[0]))
        ) {
          return
        }
        const text = raw[line]?.trim().replace(/,$/, '')
        if (text === `${JSON.stringify(key)}: ${JSON.stringify(value)}`) {
          lines[line + 1] = 'rendered-catalog'
        }
      }
    },
    { disallowComments: true }
  )
  return invalid ? {} : lines
}

// Match whole camel-case words on each side of the accidental substring.
function wordBoundary(token, file, offset) {
  if (!ts.isIdentifier(token) || token.getStart(file) > offset) {
    return false
  }
  const start = offset - token.getStart(file)
  const left = token.text.slice(0, start + 2)
  const right = token.text.slice(start + 2)
  return (
    /(?:^for|For|[a-z]Or|[Ee]rror|[Ee]ditor|[Ss]elector|[Cc]onnector|[Aa]ncestor|[Cc]oordinator|[Mm]onitor|[Mm]irror)$/.test(
      left
    ) &&
    /^Ca(?:ll(?:er|back|s)?|rd|che|pture(?:d)?|ndidate|ret|tegory|rried)(?:[A-Z0-9_]|$)/.test(right)
  )
}

const paths = JSON.parse(readFileSync(0, 'utf8'))
const result = Object.create(null)
for (const path of paths) {
  if (
    (catalogPath.test(path) || path === 'src/renderer/src/i18n/en-runtime-required.json') &&
    lstatSync(path).isFile()
  ) {
    result[path] = renderedCatalog(readFileSync(path, 'utf8'))
    continue
  }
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
  const boundKind = boundLiteralKind(file)
  const lines = new Map()
  for (const match of source.matchAll(pattern)) {
    const offset = match.index
    const line = file.getLineAndCharacterOfPosition(offset).line + 1
    const token = ts.getTokenAtPosition(file, offset)
    let kind = null
    if (wordBoundary(token, file, offset)) {
      kind = 'word-boundary'
    } else if (shellLocal(token, file, path, line, offset)) {
      kind = 'shell-local'
    } else if (safeCase.has(match[0])) {
      kind = token.getStart(file) <= offset ? boundKind(token) : null
      if (
        !kind &&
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
      } else if (!kind && token.getStart(file) <= offset && verifiedHelp(token, file)) {
        kind = 'verified-help'
      } else if (!kind) {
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
