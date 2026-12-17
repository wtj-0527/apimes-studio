import { assembledLines } from './brand_assembly.mjs'
import { timingFiles, timingEvidence, upstreamEvidence } from './brand_evidence.mjs'
import { registeredFallback } from './brand_catalog_key.mjs'
import { readFileSync, lstatSync } from 'node:fs'
import { visit } from 'jsonc-parser'
import { posix } from 'node:path'
import ts from 'typescript-api'
import { tsImport } from 'tsx/esm/api'

const { withInvokedCliCommand } = await tsImport(
  '../../../src/cli/orchestration/recovery/runtime-compatibility.ts',
  import.meta.url
)

const {
  APIMES_BRAND_POST_PROCESSOR: brand,
  applyApimesBrand,
  applyApimesAgentBrand
} = await tsImport('../../../src/shared/branding/apimes-brand.ts', import.meta.url)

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
      const options = { allowJs: true, noLib: true, noResolve: true, types: [] }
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
    if (
      ts.isStringLiteralLike(token) &&
      ts.isCallExpression(call) &&
      ts.isIdentifier(call.expression) &&
      call.arguments.length === 1 &&
      call.arguments[0] === token &&
      !/[@]|:\/\//.test(token.text)
    ) {
      const module = posix.relative(
        posix.dirname(file.fileName),
        'src/shared/branding/apimes-brand'
      )
      const specifier = module.startsWith('.') ? module : `./${module}`
      const binding = declaration(call.expression)
      for (const [fn, convert] of Object.entries({ applyApimesBrand, applyApimesAgentBrand })) {
        if (imported(binding, fn, specifier) && !convert(token.text).toLowerCase().includes(name)) {
          return 'rendered-brand'
        }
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
      !ts.isStringLiteral(call.arguments[0]) ||
      !ts.isStringLiteral(call.arguments[1]) ||
      !ts.isIdentifier(call.expression) ||
      /[{}@]/.test(call.arguments[1].text) ||
      brand.process(call.arguments[1].text).toLowerCase().includes(name) ||
      (call.arguments[1] !== token &&
        !(
          renderer &&
          call.arguments[0] === token &&
          registeredFallback(token.text, call.arguments[1].text)
        ))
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

const sshOwners = new Map([
  ['src/main/ssh/runtime-access/runtime-ssh-access.ts', 'sshAccessBlockerMessage'],
  [`src/main/ssh/targets/ssh-target-${name}d-claims.ts`, `${name}dTargetBlockerMessage`]
])
const sshCodes = new Set(
  [
    'target_not_found',
    'target_owned',
    'owner_unrecorded',
    'direct_ssh_repositories',
    'direct_ssh_folder_workspaces',
    'direct_ssh_terminal_leases',
    'saved_port_forwards',
    'dependent_state',
    'dependency_unverifiable'
  ].map((suffix) => `${name}d_migration_${suffix}`)
)

function legacyRelayCommand(token, file, line) {
  if (
    file.fileName !== 'src/main/ssh/legacy-relay/cli/legacy-relay-cli-server.ts' ||
    !ts.isStringLiteral(token) ||
    token.text !== name
  ) {
    return false
  }
  const property = token.parent
  if (
    !ts.isPropertyAssignment(property) ||
    property.name.getText(file) !== 'compatibilityCliCommand' ||
    property.initializer !== token
  ) {
    return false
  }
  const params = property.parent.parent
  if (!ts.isPropertyAssignment(params) || params.name.getText(file) !== 'params') {
    return false
  }
  const statement = params.parent.parent
  if (!ts.isReturnStatement(statement) || !ts.isCaseClause(statement.parent)) {
    return false
  }
  const clause = statement.parent
  const owner = ts.findAncestor(clause, ts.isFunctionLike)
  if (
    !owner ||
    !ts.isFunctionDeclaration(owner) ||
    owner.name?.text !== 'buildCall' ||
    clause.parent.parent.expression.getText(file) !== 'command'
  ) {
    return false
  }
  const row = file.text.slice(file.getLineStarts()[line - 1], file.getLineStarts()[line]).trim()
  return ['check', 'ask'].some(
    (action) =>
      clause.expression.getText(file) === `'orchestration ${action}'` &&
      params.parent.properties[0].getText(file) === `method: 'orchestration.${action}'` &&
      row === `compatibilityCliCommand: '${name}'${action === 'check' ? ',' : ''}`
  )
}

function migrationLiteral(token, file, line) {
  if (!ts.isStringLiteral(token)) {
    return false
  }
  const text = file.text.slice(file.getLineStarts()[line - 1], file.getLineStarts()[line]).trim()
  const owner = ts.findAncestor(token, ts.isFunctionLike)
  if (!owner || !ts.isFunctionDeclaration(owner)) {
    return false
  }
  const parent = token.parent
  if (ts.isCaseClause(parent) && parent.expression === token) {
    return (
      sshOwners.has(file.fileName) &&
      sshOwners.get(file.fileName) === owner.name?.text &&
      parent.parent.parent.expression.getText(file) === 'blocker.code' &&
      sshCodes.has(token.text) &&
      text === `case '${token.text}':`
    )
  }
  if (file.fileName === 'src/main/ssh/host-server/ssh-host-server-on-connect.ts') {
    return (
      owner.name?.text === 'afterConversion' &&
      ts.isBinaryExpression(parent) &&
      text === `if (result.code === '${name}d_migration_terminals') {`
    )
  }
  if (
    file.fileName !== `src/shared/${name}d-migration/${name}d-migration-terminal-restore-hints.ts`
  ) {
    return false
  }
  const prefix = `${name}d_migration_terminal_restore_hints_`
  return (
    owner.name?.text ===
      `parse${name[0].toUpperCase() + name.slice(1)}dMigrationTerminalRestoreHintsText` &&
    ts.isNewExpression(parent) &&
    ts.isThrowStatement(parent.parent) &&
    [`${prefix}too_large`, `${prefix}not_json`].includes(token.text) &&
    text === `throw new Error('${token.text}')`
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
  if (timingFiles.has(path) && lstatSync(path).isFile()) {
    result[path] = timingEvidence(readFileSync(path), name, path)
    continue
  }
  if (path === 'config/reliability-gates.jsonc' && lstatSync(path).isFile()) {
    result[path] = upstreamEvidence(readFileSync(path, 'utf8'), name)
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
  const { assembled, inherited } = assembledLines(file, name)
  const boundKind = boundLiteralKind(file)
  const lines = new Map()
  for (const match of source.matchAll(pattern)) {
    const offset = match.index
    const line = file.getLineAndCharacterOfPosition(offset).line + 1
    const token = ts.getTokenAtPosition(file, offset)
    let kind = null
    if (token.getStart(file) <= offset && legacyRelayCommand(token, file, line)) {
      kind = 'relay-protocol'
    } else if (token.getStart(file) <= offset && migrationLiteral(token, file, line)) {
      kind = 'migration-protocol'
    } else if (wordBoundary(token, file, offset)) {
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
        kind =
          ts.isTypeReferenceNode(token.parent) && token.parent.typeName === token
            ? 'type-reference'
            : 'identifier'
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
