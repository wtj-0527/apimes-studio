import { auditWindowTitles } from './audit-window-titles.mjs'
import { isWorkerMetadataProbe, runtimeNameFindings } from './audit-runtime-names.mjs'
import { mobileNativeNameFindings } from './audit-mobile-native-names.mjs'
import { reportAgentText } from './agent-text-names.mjs'
import { appSentenceFindings } from './app-sentences.mjs'
import { inAppMail, stale, unapprovedPluginCopy } from './brand-copy-policy.mjs'
export { stale } from './brand-copy-policy.mjs'
import { execFileSync } from 'node:child_process'
import { lstatSync, readFileSync } from 'node:fs'
import './register-product-ts.mjs'
import { pathToFileURL } from 'node:url'
import ts from 'typescript-api'
import { legacyConstant, allowedLegacyReference } from './legacy-machine-uses.mjs'

const { APIMES_BRAND_POST_PROCESSOR: brand } =
  await import('../../../src/shared/branding/apimes-brand.ts')
// Mail senders reach the chat through the same name the chat shows for them.
const { senderAddressName } =
  await import('../../../src/shared/orchestration/mailbox/sender-address-name.ts')
const senderShown = (value) => senderAddressName(value) ?? ''

export function translation(key, value) {
  let result = brand.process(value, key)
  // language-dropdown-groups removes the marketplace action in the fork.
  if (key === 'languages.browseOnlineLabel') {
    result = result.replace('orca.dev', '')
  }
  if (
    /^auto\.components\.settings\.(PluginInstallDialog\.localHelp|pluginError\.(installManifestInvalid|installManifestMissing|installReservedIdentity|invalidManifest|invalidManifestMissing))$/.test(
      key
    )
  ) {
    result = result.replace('apimes-studio-plugin.json / orca-plugin.json', '')
  }
  if (key === 'auto.components.settings.PluginMarketplaceSourceDialog.urlDescription') {
    result = result.replace('orca-catalog.json', '')
  }
  return result
}

function communityGuarded(node) {
  const gate = 'apimesShowsUpstreamCommunity()'
  const and = (expr) =>
    ts.isBinaryExpression(expr) && expr.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken
  const gated = (expr) =>
    and(expr) ? gated(expr.left) || gated(expr.right) : expr.getText() === gate
  for (let child = node; child.parent; child = child.parent) {
    const parent = child.parent
    if (
      ts.isConditionalExpression(parent) &&
      parent.whenTrue === child &&
      gated(parent.condition)
    ) {
      return true
    }
    if (and(parent) && parent.right === child && gated(parent.left)) {
      return true
    }
    if (
      ts.isBlock(parent) &&
      parent.statements.some(
        (statement) =>
          statement.end <= child.pos &&
          ts.isIfStatement(statement) &&
          statement.expression.getText() === `!${gate}` &&
          ts.isBlock(statement.thenStatement) &&
          statement.thenStatement.statements[0]?.kind === ts.SyntaxKind.ReturnStatement
      )
    ) {
      return true
    }
  }
  return false
}

export function outputs(file, source, check, report) {
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true)
  const scopes = [new Map()]
  const cli = file.startsWith('src/cli/')
  const main = file.startsWith('src/main/')
  function string(node, depth = 0) {
    if (!node || depth > 10) {
      return '?'
    }
    const read = (child) => string(child, depth + 1)
    if (ts.isStringLiteralLike(node) || ts.isJsxText(node)) {
      return node.text
    }
    if (ts.isIdentifier(node)) {
      for (let i = scopes.length - 1; i >= 0; i--) {
        if (scopes[i].has(node.text)) {
          return read(scopes[i].get(node.text))
        }
      }
      return '?'
    }
    if (ts.isCallExpression(node) && /^applyApimes(Agent)?Brand$/.test(node.expression.getText())) {
      return brand.process(read(node.arguments[0]))
    }
    if (ts.isParenthesizedExpression(node) || ts.isJsxExpression(node) || ts.isAsExpression(node)) {
      return read(node.expression)
    }
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
      return read(node.left) + read(node.right)
    }
    if (ts.isTemplateExpression(node)) {
      return (
        node.head.text +
        node.templateSpans.map((span) => read(span.expression) + span.literal.text).join('')
      )
    }
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === 'join' &&
      ts.isArrayLiteralExpression(node.expression.expression)
    ) {
      return node.expression.expression.elements.map(read).join(read(node.arguments[0]))
    }
    return '?'
  }
  function key(node) {
    if (!node) {
      return ''
    }
    if (ts.isComputedPropertyName(node)) {
      return string(node.expression) === '?' ? node.expression.getText() : string(node.expression)
    }
    if (ts.isIdentifier(node)) {
      return node.text
    }
    return string(node)
  }
  const identityKey =
    /^(?:user[-_]?agent|originator|CLAUDE_CODE_ENTRYPOINT(?:_ON_REQUESTS)?|CLAUDE_ENTRYPOINT_ENV|CODEX_ORIGINATOR_OVERRIDE_ENV|CLAUDE_AGENT_SDK_CLIENT_APP|CODEX_INTERNAL_ORIGINATOR_OVERRIDE|ANTHROPIC_CUSTOM_HEADERS|OPENAI_CUSTOM_HEADERS)$/i
  // x-orca-since and x-orca-enum-since are plugin schema keywords.
  const legacyHeader = /^x-orca-(?!(?:enum-)?since$)/i
  function insideLiveRegistration(node) {
    const guard = node.parent?.parent?.parent
    const loop = guard?.parent?.parent
    return (
      node.right.getText() === 'source' &&
      guard &&
      ts.isIfStatement(guard) &&
      guard.expression.getText() === 'source !== current' &&
      loop &&
      ts.isForOfStatement(loop) &&
      loop.expression.getText() === 'await liveRegistrations(source, now())'
    )
  }
  function visit(node) {
    if (
      (((ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) &&
        /^(?:StarNagCard|SecondaryStarNagRunObserver|StarNagAgentValueMomentObserver|GeneralSupportStarAction|GitHubStar\w*)$/.test(
          node.tagName.getText()
        )) ||
        (ts.isNewExpression(node) && node.expression.getText() === 'StarNagService') ||
        (ts.isCallExpression(node) &&
          node.arguments[0]?.text === 'star-nag:show' &&
          node.expression.getText().endsWith('.send'))) &&
      !communityGuarded(node)
    ) {
      check(
        tree.getLineAndCharacterOfPosition(node.getStart()).line + 1,
        'orca unguarded GitHub Star entry',
        true
      )
    }
    if (
      (file === 'src/main/updater/lifecycle/serve-supervisor-install-park.ts' &&
        ts.isBinaryExpression(node) &&
        node.left.getText() === 'dir' &&
        node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
        !insideLiveRegistration(node)) ||
      (ts.isPropertyAssignment(node) &&
        key(node.name) === 'apimesCompatibilityPark' &&
        !(
          file === 'src/main/updater/lifecycle/serve-supervisor-install-park.ts' &&
          ts.isConditionalExpression(node.parent.parent) &&
          node.parent.parent.condition.getText() === 'dir !== current'
        )) ||
      (ts.isCallExpression(node) &&
        /^(?:writeRecordDurably|writeFile(?:Sync)?|mkdir(?:Sync)?)$/.test(
          node.expression.getText()
        ) &&
        /\balternate\b/.test(node.arguments[0]?.getText() ?? ''))
    ) {
      check(
        tree.getLineAndCharacterOfPosition(node.getStart()).line + 1,
        'orca legacy coordination write',
        true
      )
    }
    if (
      ts.isIdentifier(node) &&
      node.text === 'legacyMachine' &&
      !allowedLegacyReference(file, node)
    ) {
      check(
        tree.getLineAndCharacterOfPosition(node.getStart()).line + 1,
        `orca legacyMachine: ${node.parent.getText()}`,
        true
      )
    }
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      /(?:^|\/)apimes-legacy-machine(?:\.[cm]?[jt]s)?$/.test(node.moduleSpecifier?.text ?? '') &&
      (ts.isExportDeclaration(node) ||
        !node.importClause?.namedBindings?.elements?.every(
          (item) => item.name.text === 'legacyMachine' && !item.propertyName
        ))
    ) {
      check(
        tree.getLineAndCharacterOfPosition(node.getStart()).line + 1,
        `orca legacy import: ${node.getText()}`,
        true
      )
    }
    const scoped = ts.isBlock(node) || ts.isFunctionLike(node)
    if (scoped) {
      scopes.push(new Map())
    }
    const emit = (child, transform = (value) => value, identity = false) => {
      if (!child) {
        return
      }
      if (ts.isConditionalExpression(child)) {
        emit(child.whenTrue, transform, identity)
        emit(child.whenFalse, transform, identity)
        return
      }
      const raw = string(child)
      check(tree.getLineAndCharacterOfPosition(child.getStart()).line + 1, transform(raw), identity)
    }
    if (main) {
      auditWindowTitles(file, node, emit, key, (message) =>
        report(tree.getLineAndCharacterOfPosition(node.getStart()).line + 1, message)
      )
    }
    const machineOutput = (child) => {
      if (file.endsWith('/general-search.ts')) {
        return
      }
      if (!child || /(?:fixtures?|test-harness|test-support|\/testing\/)/.test(file)) {
        return
      }
      const value = string(child)
      if (/__ORCA_|(?:^|[./\\\s-])orca(?=$|[@./\\\s-])/i.test(value)) {
        emit(child, undefined, true)
      }
    }
    if (ts.isStringLiteralLike(node) || ts.isTemplateExpression(node)) {
      const value = string(node)
      if (unapprovedPluginCopy(file, value)) {
        emit(node, undefined, true)
      }
      if (
        !legacyConstant(file, node) &&
        (/(?:orca[/\\]bundle-coordination|orca-(?:checkout-identity|port-scan-|history-(?:cleanup-stamp|settled-conflicts)|shell-(?:ready|start|exit)|appimage-stable-launcher|serve-bare-orca-dispatcher)|ORCA-SYSTEM-SSH-OK|orca checkpoint ref=|Orca-Checkpoint-Lfs-Filters:|# Orca managed WSL CLI|:orca_(?:setup_script|msys_restored)|__orca_(?:has_feature|wsl_exit)|__ORCAD_(?:RECORD_|BUILD_HASH|FENCE_LOST|RUNTIME|ENTRY|READINESS|LIVENESS|LOG_TAIL)|__ORCA_(?:WSL_|NODE_VERSION|NPM_VERSION|REMOTE_PLATFORM|SHELL_PATH|HOST_PROXY_ENV|DIRECTORY_|LOGIN_SHELL_ENV)|\$\{?_*orca_\w+|native\/orca-terminal-host\/(?:\.build|target))/.test(
          value
        ) ||
          /orca_(?:ptys_|agents\.slice|pty_|provider_)/.test(value) ||
          (/\\pipe\\orca-/.test(value) &&
            !(
              file === 'src/main/pty/rust-pty-host/rust-pty-host-endpoint.ts' &&
              value.endsWith('\\orca-pty-host-v1-?')
            ) &&
            !(
              file === 'src/main/windows/windows-job-suspended-child.ts' &&
              value.endsWith('\\orca-agent-?-?')
            )) ||
          (value === 'orca-plugin.json' && file.includes('/plugins/')) ||
          (file.endsWith('/claude-agent-teams-service.ts') && value === 'orca') ||
          (/\/(?:plugin-type-files|plugin-.*template[s]?|plugin-manifest|bun-aot-runtime-download|claude-agent-teams-service|configure-process)\.ts$/.test(
            file
          ) &&
            /^(?:orca-plugin\.json|\.orca(?:\/types)?|orca-runtime(?:\.exe)?|orca-dev)$/.test(
              value
            )))
      ) {
        emit(node, undefined, true)
      }
      if (
        /\b(?:echo|printf|Write-Output|Write-Host|Write-Error|WriteLine)\s*[(\s][^\n]*(?:\bOrca\b|\borca |__ORCA_\w+_COMPLETE__)/.test(
          value
        ) &&
        !cli
      ) {
        emit(node, undefined, true)
      }
    }
    if (
      ts.isPropertyAssignment(node) &&
      /^(dirName|command|startupCommand|terminalTitle|GIT_(?:AUTHOR|COMMITTER)_(?:NAME|EMAIL))$/.test(
        key(node.name)
      )
    ) {
      machineOutput(node.initializer)
    }
    const identity = (value) => emit(value, undefined, true)
    if (ts.isPropertyAssignment(node)) {
      const field = key(node.name)
      if (identityKey.test(field) || legacyHeader.test(field)) {
        identity(node.initializer)
        if (legacyHeader.test(field)) {
          identity(ts.isComputedPropertyName(node.name) ? node.name.expression : node.name)
        }
      }
      if (/^(?:name|title|version)$/.test(field) && ts.isObjectLiteralExpression(node.parent)) {
        const owner = node.parent.parent
        if (
          /(?:client|server)_?info$/i.test(key(owner.name)) ||
          (ts.isReturnStatement(owner) &&
            /clientInfo$/i.test(owner.parent.parent.name?.getText() ?? ''))
        ) {
          identity(node.initializer)
        }
      }
    }
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
      const lhs = node.left
      const field = ts.isElementAccessExpression(lhs)
        ? string(lhs.argumentExpression)
        : key(lhs.name)
      if (identityKey.test(field)) {
        identity(node.right)
      }
    }
    if (
      ts.isCallExpression(node) &&
      /\.(set|append|setHeader|appendHeader)$/i.test(node.expression.getText())
    ) {
      const [header, value] = node.arguments
      if (identityKey.test(string(header))) {
        identity(value)
      }
      if (legacyHeader.test(string(header))) {
        identity(header)
      }
    }
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.initializer &&
      node.parent.flags & ts.NodeFlags.Const
    ) {
      if (
        /(?:COMPLETION_PREFIX|COMPLETION_MARKER|gitRelPath|STAGING_RELATIVE_DIR|WORKSPACE_DIRECTORY|PROMPT_DIR_NAME|QUARANTINE_DIR_PREFIX|TMUX_DIR)$/.test(
          node.name.text
        )
      ) {
        machineOutput(node.initializer)
      }
      scopes.at(-1).set(node.name.text, node.initializer)
      if (/(?:USER_AGENT|CLAUDE_CHAT_ENTRYPOINT|ORIGINATOR)$/i.test(node.name.text)) {
        identity(node.initializer)
      }
      if (/^APIMES_(FEEDBACK_REPO|TICKETS)_URL$/.test(node.name.text)) {
        emit(node.initializer)
      }
      if (node.name.text.endsWith('_SENDER')) {
        emit(node.initializer, senderShown)
      }
    }
    if (
      ts.isPropertyAssignment(node) &&
      node.name.getText() === 'from' &&
      ts.isObjectLiteralExpression(node.parent) &&
      ts.isCallExpression(node.parent.parent) &&
      node.parent.parent.expression.getText().split('.').pop() === 'insertMessage'
    ) {
      emit(node.initializer, senderShown)
    }
    // Mail is shown as stored, so the app writes its own mail in its name (appMailInOwnName).
    if (
      ts.isPropertyAssignment(node) &&
      /^(subject|body)$/.test(node.name.getText()) &&
      ts.isObjectLiteralExpression(node.parent) &&
      node.parent.properties.some(
        (p) => p !== node && /^(subject|body)$/.test(p.name?.getText())
      ) &&
      !inAppMail(node)
    ) {
      emit(node.initializer)
    }
    if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      node.left.getText() === 'document.title'
    ) {
      emit(node.right)
    }
    if (ts.isJsxElement(node) && node.children.some(ts.isJsxExpression)) {
      const joined = node.children.map((child) => string(child)).join('')
      if (stale(joined) && !node.children.some((child) => stale(string(child)))) {
        check(tree.getLineAndCharacterOfPosition(node.getStart()).line + 1, joined)
      }
    }
    if (ts.isJsxText(node)) {
      emit(node)
    }
    if (ts.isJsxExpression(node) && ts.isJsxElement(node.parent)) {
      emit(node.expression)
    }
    if (
      ts.isJsxAttribute(node) &&
      /^(title|aria-label|alt|placeholder|href|label)$/.test(node.name.getText())
    ) {
      emit(node.initializer)
    }
    if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
      const target = node.expression.getText()
      const name = target.split('.').pop()
      const args = node.arguments ?? []
      if (
        /^(?:mkdir|mkdirSync|mkdtemp|mkdtempSync|writeFile|writeFileSync|setTerminalTitle|makePath)$/.test(
          name
        )
      ) {
        machineOutput(args[0])
      }
      if (name === 'join') {
        const oldRoot = args.find(
          (arg, i) =>
            (string(arg) === 'Orca' && string(args[i + 1]) === 'install.lock') ||
            (string(arg) === 'orca' && i > 0 && string(args[i - 1]) === 'Application Support')
        )
        if (oldRoot && !isWorkerMetadataProbe(file, node)) {
          emit(oldRoot, undefined, true)
        }
      }
      if (name === 'joinWorktreeRelativePath') {
        machineOutput(args[1])
      }
      if (/^(?:writeToTerminal|writeToPty|sendCommand|writePty)$/.test(name)) {
        args.forEach(machineOutput)
      }
      if (
        name === 'join' &&
        args.length > 1 &&
        /(?:tmpdir|tempDir|gitDir|worktree|workspace|homedir|destination|objects|staging)/i.test(
          args[0].getText()
        )
      ) {
        args.slice(1).forEach(machineOutput)
      }
      if (/^toast\.(error|info|success|warning|message)$/.test(target)) {
        emit(args[0])
      }
      if (name === 't' || name === 'translate') {
        emit(args[1], (value) => translation(string(args[0]), value))
      }
      if (
        /^(writeText|copyToClipboard|setTitle|openExternal|alert|showErrorBox|toast|push|write|Error)$/.test(
          name
        )
      ) {
        if (name === 'push' && !file.includes('diagnostics')) {
          return ts.forEachChild(node, visit)
        }
        // Main errors are checked as IPC/RPC responses. Clipboard and link targets leave verbatim.
        const branded =
          name === 'showErrorBox' ||
          (name === 'Error' && (main || cli)) ||
          (cli && name === 'write')
        for (const arg of args) {
          emit(arg, branded ? (value) => brand.process(value) : undefined)
        }
      }
    }
    ts.forEachChild(node, visit)
    if (scoped) {
      scopes.pop()
    }
  }
  visit(tree)
}

function audit() {
  const files = execFileSync('git', ['ls-files', '-z'], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024
  })
    .split('\0')
    .filter(Boolean)
  let messages = 0,
    findings = 0,
    candidates = 0
  for (const file of files) {
    if (!lstatSync(file).isFile()) {
      continue
    }
    const data = readFileSync(file)
    if (data.subarray(0, 8192).includes(0)) {
      continue
    }
    const source = data.toString()
    for (const [line, name] of [
      ...runtimeNameFindings(file, source),
      ...mobileNativeNameFindings(file, source)
    ]) {
      findings++
      console.error(file, line, name)
    }
    if (
      /^(?:src|mobile|native|config)\//.test(file) &&
      ![
        'src/main/apimes/apimes-hook-script-names.ts',
        'src/main/apimes/apimes-hook-script-names.test.ts'
      ].includes(file)
    ) {
      const machineName =
        /[o]rca-worktree-cow-clone|\.orca-(memories-migration|pending-commit\.json|outbound|owned|empty|cow-stage|hook-curl)\b|\.orcad-(probe|launch\.lock|launch-boot-)|orca:(homeTabOrder|activityItemClears|homeWorkspaceView|feedPreviewLayout|fileExplorerCompactFolders|nativeChat:recentMentions)/.exec(
          source
        )
      if (machineName) {
        findings++
        console.error(file, source.slice(0, machineName.index).split('\n').length, machineName[0])
      }
    }
    const report = (line, value) => {
      findings++
      console.error(file, line, value.slice(0, 130))
    }
    const check = (line, value, identity) => {
      if (stale(value, identity)) {
        report(line, value)
      }
    }
    if (
      /\/(?:i18n\/(?:locales\/|en-runtime-required)|branding\/apimes-locale-fill\/|i18n\/apimes-locale-fill\/).*\.json$/.test(
        file
      )
    ) {
      function walk(key, value) {
        if (typeof value === 'string') {
          messages++
          check(key, translation(key, value))
        } else {
          for (const [name, child] of Object.entries(value ?? {})) {
            walk(key ? `${key}.${name}` : name, child)
          }
        }
      }
      walk('', JSON.parse(source))
      continue
    }
    if (/orca|stably\.ai/i.test(source)) {
      candidates++
    }
    if (
      /(?:\.(?:test|test-fixtures|fixture|spec)\.|-test-fixture\.|__fixtures__\/|^tests\/|\/[^/]+-eval\/)/.test(
        file
      )
    ) {
      continue
    }
    if (/\.mdx?$/.test(file)) {
      for (const match of source.matchAll(
        /\]\((https?:\/\/github\.com\/stablyai\/orca\/issues(?!\/\d)[^)]*)\)/gi
      )) {
        check(source.slice(0, match.index).split('\n').length, match[1])
      }
    }
    const product =
      /^(?:src\/|mobile\/src\/|resources\/|config\/scripts\/(?:build|bot-apps|workflow\/pr-admission)\/)/.test(
        file
      )
    if (product && /\.[cm]?[jt]sx?$/.test(file)) {
      outputs(file, source, check, report)
    }
    if ((product || /\.html?$/.test(file)) && !/(?:\/fixtures\.html|\/mock-)/.test(file)) {
      for (const match of source.matchAll(/<title>([^<>]+)<\/title>/gi)) {
        check(source.slice(0, match.index).split('\n').length, match[1])
      }
    }
    if (
      /^(mobile\/README|src\/cli\/skills\/guides\/.*|docs\/site\/content\/docs\/(github-errors|troubleshooting))\.mdx?$/.test(
        file
      )
    ) {
      source.split('\n').forEach((line, i) => {
        const prose = line.replace(
          /\borca\.[a-zA-Z]\w*|\borca-(?:plugin|catalog)\.json|\bactivate\(orca\b|['"`]orca['"`]|--external:orca\b|\borca: OrcaFrameApi/g,
          ''
        )
        check(i + 1, prose)
      })
    }
  }
  // Reasons returned as data are renamed by apimes-app-sentences.json: it must know each sentence.
  const unknown = appSentenceFindings()
  for (const [file, line, text] of unknown) {
    findings++
    console.error(file, line, `returned as data: ${text.slice(0, 130)}`)
  }
  if (unknown.length > 0) {
    console.error(
      'Run `node config/scripts/branding/app-sentences.mjs --write` and commit the catalog; wrap what it still lists in applyApimesBrand().'
    )
  }
  findings += reportAgentText()
  console.log({ files: files.length, candidates, messages, findings })
  if (findings || !messages) {
    process.exitCode = 1
  }
}
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  audit()
}
