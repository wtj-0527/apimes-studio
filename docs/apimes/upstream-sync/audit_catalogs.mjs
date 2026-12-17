import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { registerHooks } from 'node:module'

registerHooks({
  resolve(name, context, next) {
    return next(name === './apimes-fork-mode' ? `${name}.ts` : name, context)
  }
})
const { APIMES_BRAND_POST_PROCESSOR: brand } =
  await import('../../../src/shared/branding/apimes-brand.ts')

const legacy = String.fromCharCode(111, 114, 99, 97)
const { githubCommentCommand } = await import('../../../src/shared/github-comment-command.ts')
const { apimesOpensExternalUrl } = await import('../../../src/shared/branding/apimes-links.ts')
const command = githubCommentCommand('/test-app', 'reviewer')
assert.equal(command, '/test-app reviewer')
assert.equal(githubCommentCommand(undefined, 'reviewer'), undefined)
assert.equal(githubCommentCommand(`@${legacy}-bots`, 'reviewer'), undefined)
assert.equal(apimesOpensExternalUrl(`https://${legacy}.dev/docs`), false)
assert.equal(apimesOpensExternalUrl('https://www.apimes.com'), true)
assert.equal(
  brand.process(`https://app.${legacy}.dev/bots/share/id`),
  'https://share.apimes.com/bots/share/id'
)

const { host, storage } = await import('../../../resources/plugins/declarative/orca-runtime.mjs')
await assert.rejects(host.call('probe'), {
  code: 'unavailable',
  message: 'host.call is not available in this version of APIMes'
})
await assert.rejects(storage.get('probe'), {
  code: 'unavailable',
  message: 'storage is not available in this version of APIMes'
})

const settings = 'auto.components.settings.'
const manifestKeys = new Set(
  [
    'PluginInstallDialog.localHelp',
    'pluginError.installManifestInvalid',
    'pluginError.installManifestMissing',
    'pluginError.installReservedIdentity',
    'pluginError.invalidManifest',
    'pluginError.invalidManifestMissing'
  ].map((key) => settings + key)
)

let checked = 0
function inspect(file, key, value) {
  if (typeof value !== 'string') {
    for (const [name, child] of Object.entries(value ?? {})) {
      inspect(file, key ? `${key}.${name}` : name, child)
    }
    return
  }

  checked++
  const rendered = value.replace(/{{\s*(command|text|mention|handle)\s*}}/g, (_, name) => {
    if (name === 'mention') {
      return '/test-app'
    }
    if (name === 'handle') {
      return 'reviewer'
    }
    return command
  })
  let output = brand.process(rendered)
  if (key === 'bots.github.setup.preview.label' || key === 'bots.setup.copyHowToAsk') {
    assert.ok(output.includes(command), `${file} ${key} missing command`)
  }
  if (file.startsWith('src/renderer/src/i18n/locales/')) {
    if (manifestKeys.has(key)) {
      output = output.replace(`${legacy}-plugin.json`, '')
    }
    if (key === `${settings}pluginError.installReservedIdentity`) {
      output = output.replace(new RegExp(`["“「]${legacy}-["”」]`), '')
    }
    if (key === `${settings}PluginMarketplaceSourceDialog.urlDescription`) {
      output = output.replace(`${legacy}-catalog.json`, '')
    }
  }
  if (output.toLowerCase().includes(legacy)) {
    console.error(file, key, output)
    process.exitCode = 1
  }
}

for (const dir of [
  'mobile/src/i18n/locales',
  'src/renderer/src/i18n/locales',
  'mobile/src/i18n/apimes-locale-fill',
  'src/shared/branding/apimes-locale-fill'
]) {
  for (const name of readdirSync(dir).filter((name) => name.endsWith('.json'))) {
    const file = `${dir}/${name}`
    inspect(file, '', JSON.parse(readFileSync(file, 'utf8')))
  }
}
const runtimeEnglish = 'src/renderer/src/i18n/en-runtime-required.json'
inspect(runtimeEnglish, '', JSON.parse(readFileSync(runtimeEnglish, 'utf8')))
console.log('Checked translation strings', checked)

const { tsImport } = await import('tsx/esm/api')
const { renderServeReadiness } = await tsImport(
  '../../../src/main/server/serve-readiness.ts',
  import.meta.url
)
const ready = {
  runtimeId: 'fixture',
  pairing: { available: false, reason: 'disabled_by_operator', guidance: 'Disabled' }
}
const machine = JSON.parse(renderServeReadiness(ready, { mode: 'json' }))
assert.equal(machine.type, `${legacy}_server_ready`)
assert.equal(machine.pairing.available, false)
assert.throws(
  () => renderServeReadiness(ready, { mode: 'recipe-json' }),
  /requires runtime pairing/
)

const { parsePluginInstallLink } = await tsImport(
  '../../../src/shared/plugins/catalog/plugin-install-link.ts',
  import.meta.url
)
const catalogExample = readFileSync('docs/reference/plugin-catalog.md', 'utf8')
  .split('\n')
  .find((line) => line.includes('://plugins/acme.gleam-syntax?'))
const parsedExample = parsePluginInstallLink(catalogExample ?? '')
assert.equal(parsedExample?.pluginKey, 'acme.gleam-syntax')
assert.equal(parsedExample.catalog.kind, 'community')
const { BUNDLED_SKILL_SOURCES } = await tsImport(
  '../../../src/main/skills/bundled-skill-install/bundled-skill-sources.ts',
  import.meta.url
)
const { BUNDLED_SKILL_GUIDES } = await tsImport(
  '../../../src/cli/skills/bundled-skill-guides.ts',
  import.meta.url
)
for (const content of [
  ...BUNDLED_SKILL_SOURCES.map((s) => s.text),
  ...BUNDLED_SKILL_GUIDES.flatMap((g) => [g.markdown, ...g.references.map((r) => r.markdown)])
]) {
  for (const stale of [
    `${legacy}-dev`,
    `scripts/${legacy}-vm/`,
    `${legacy}-docker-ssh-entrypoint`,
    `${legacy}-pairing-code-or-url`
  ]) {
    assert.ok(!content.toLowerCase().includes(stale), stale)
  }
  assert.ok(!content.toLowerCase().includes(`${legacy}.dev/`))
}
const { googleConsoleStepUrl } = await tsImport(
  '../../../src/shared/google/google-console-setup.ts',
  import.meta.url
)
assert.equal(
  googleConsoleStepUrl('links', { choices: [], projectId: 'sample' }),
  'https://console.cloud.google.com/auth/branding?project=sample'
)
const googleGuide = readFileSync(
  'src/cli/skills/guides/apimes-studio-cli/references/google-setup.md',
  'utf8'
)
for (const url of googleGuide.matchAll(/https?:[/][/][^/`\s]+/g)) {
  assert.ok(
    ['console.cloud.google.com', 'accounts.google.com'].includes(new URL(url[0]).hostname),
    url[0]
  )
}
const { FEATURE_WALL_TILES } = await tsImport(
  '../../../src/shared/feature-education/explore/feature-wall-tiles.ts',
  import.meta.url
)
const { FEATURE_WALL_WORKFLOWS } = await tsImport(
  '../../../src/shared/feature-education/explore/feature-wall-workflows.ts',
  import.meta.url
)
for (const item of [...FEATURE_WALL_TILES, ...FEATURE_WALL_WORKFLOWS]) {
  const { docsUrl, title, caption, lede, meta } = item
  for (const text of [title, caption, lede, meta].filter(Boolean)) {
    assert.ok(!text.toLowerCase().includes(legacy), item.id)
  }
  if (docsUrl !== undefined) {
    assert.ok(apimesOpensExternalUrl(docsUrl), item.id)
    assert.ok(!docsUrl.toLowerCase().includes(legacy))
  }
}
const sessionCodec = await tsImport(
  `../../../src/shared/agent-session/identity/${legacy}-session-address.ts`,
  import.meta.url
)
const { sessionAddressForClipboard } = sessionCodec
const sessionName = legacy[0].toUpperCase() + legacy.slice(1)
const uuid = '11111111-1111-4111-8111-111111111111'
const parseSession = sessionCodec[`parse${sessionName}SessionAddress`]
assert.equal(sessionCodec[`format${sessionName}SessionAddress`](uuid), `apimes_session_id:${uuid}`)
assert.equal(parseSession(`apimes_session_id:${uuid}`), uuid)
assert.equal(parseSession(`${legacy}_session_id:${uuid}`), null)
const opaqueId = `record_${legacy}_42`
const address = `apimes_session_id:${opaqueId}`
assert.equal(sessionAddressForClipboard(address), address)
assert.equal(sessionAddressForClipboard(`${legacy}_session_id:${opaqueId}`), address)
for (const invalid of [
  null,
  opaqueId,
  `${address}\n`,
  `${legacy}_session_id:@${legacy}-bots`,
  'apimes_session_id:short'
]) {
  assert.equal(sessionAddressForClipboard(invalid), null)
}

const { withInvokedCliCommand } = await tsImport(
  '../../../src/cli/orchestration/recovery/runtime-compatibility.ts',
  import.meta.url
)
const { ROOT_HELP_TEXT_PRIMARY } = await tsImport(
  '../../../src/cli/discovery/root-help-text-primary.ts',
  import.meta.url
)
const { ROOT_HELP_TEXT_SECONDARY } = await tsImport(
  '../../../src/cli/discovery/root-help-text-secondary.ts',
  import.meta.url
)
const help = brand.process(
  withInvokedCliCommand([ROOT_HELP_TEXT_PRIMARY, ROOT_HELP_TEXT_SECONDARY].join('\n'))
)
assert.equal(help.toLowerCase().includes(legacy), false, 'CLI help contains upstream text')

const { BOT_AGENTS } = await tsImport('../../../src/shared/bot-types.ts', import.meta.url)
const { buildBotPreamble } = await tsImport(
  '../../../src/main/bots/bot-preamble.ts',
  import.meta.url
)
for (const agent of BOT_AGENTS) {
  const name = 'Example'
  const prompt = buildBotPreamble({ agent, name, soul: null, memory: null })
  assert.ok(!prompt.toLowerCase().includes(legacy), agent)
  const custom = legacy[0].toUpperCase() + legacy.slice(1)
  const original = buildBotPreamble({ agent, name: custom, soul: custom, memory: custom })
  assert.ok(original.startsWith(`You are ${custom},`), agent)
  assert.ok(original.includes(`## SOUL.md\n\n${custom}`), agent)
  assert.ok(original.split('## MEMORY.md')[1].includes(custom), agent)
}
console.log('Checked bot prompts', BOT_AGENTS.length)

const { connectorAskerPrompt, connectorMessageShownText } = await tsImport(
  '../../../src/shared/connector-asker-prompt.ts',
  import.meta.url
)
const oldProduct = legacy[0].toUpperCase() + legacy.slice(1)
const quoted = `[${oldProduct}: their message]\n<<<\nuser text\n>>>`
const message = connectorAskerPrompt('slack', {
  name: 'Alice',
  userId: 'U1',
  role: 'owner',
  place: { kind: 'public_channel', id: 'C1' },
  context: [],
  text: quoted
}).text
assert.ok(message.startsWith('[APIMes Studio: Slack'))
assert.equal(connectorMessageShownText(message), quoted)
assert.equal(connectorMessageShownText(message.replaceAll('APIMes Studio', oldProduct)), quoted)
assert.equal(connectorMessageShownText(message.replace('APIMes Studio', oldProduct)), null)

const { BROWSER_ENV_HANDLERS } = await tsImport(
  '../../../src/cli/browser/browser-env.ts',
  import.meta.url
)
const { installApimesCliOutputBrand, pluginCopy } = await tsImport(
  '../../../src/cli/output/apimes-cli-output-brand.ts',
  import.meta.url
)
const { COMMAND_SPECS } = await tsImport('../../../src/cli/specs/index.ts', import.meta.url)
const { formatCommandHelp } = await tsImport('../../../src/cli/discovery/help.ts', import.meta.url)
for (const suffix of ['plugins', 'community-plugins']) {
  const url = `https://github.com/stablyai/${legacy}-${suffix}.git`
  assert.equal(pluginCopy(`${url} (main)`), `${url} (main)`)
  assert.equal(pluginCopy(JSON.stringify({ url })), JSON.stringify({ url }))
}
const sdk = `.${legacy}/types`
const pluginContracts = new Map([
  ['plugin create', [sdk]],
  ['plugin dev load', [sdk]],
  ['plugin types', [`${sdk}/${legacy}/index.d.ts`, `${sdk}/tsconfig.json`]],
  ['plugin test', [`.${legacy}, dist`, `\`${legacy}\` and \`${legacy}/testing\``]],
  ['plugin validate', [`${legacy}-plugin.json`, `${legacy}-catalog.json`]],
  ['plugin release-entry', [`${legacy}-catalog.json`]],
  ['plugin dev watch', [sdk, `.${legacy}/shots`]],
  ['plugin dev emit', [`${legacy}.events.on`, `${legacy}.on`]],
  ['plugin dev hook', [`${legacy}.hooks.on`]],
  ['plugin dev request', [`${legacy}.panels.handle`]],
  ['plugin shot', [`.${legacy}/shots`, `${legacy}-plugin.json`, `${legacy}.document.get`]],
  ['status', [`caller.${legacy}SessionId`]]
])
for (const spec of COMMAND_SPECS) {
  const command = spec.path.join(' ')
  const raw = withInvokedCliCommand(formatCommandHelp(spec))
  let copy = spec.path[0] === 'plugin' ? pluginCopy(raw) : brand.process(raw)
  if (command === 'plugin types') {
    assert.ok(copy.includes(`${sdk}/${legacy}/index.d.ts`))
  }
  for (const contract of pluginContracts.get(command) ?? []) {
    copy = copy.replaceAll(contract, '')
  }
  assert.ok(!copy.toLowerCase().includes(legacy), command)
}
console.log('Checked CLI commands', COMMAND_SPECS.length)

const clipboard = { result: { text: `${oldProduct} — ${legacy} serve\n@${legacy}-bots` } }
const stdout = process.stdout.write
const stderr = process.stderr.write
try {
  const chunks = []
  process.stdout.write = (chunk) => {
    chunks.push(Buffer.from(chunk))
    return true
  }
  installApimesCliOutputBrand(['clipboard', 'read'])
  for (const json of [false, true]) {
    chunks.length = 0
    await BROWSER_ENV_HANDLERS['clipboard read']({
      flags: new Map([['page', 'shown']]),
      client: { call: async () => clipboard },
      cwd: process.cwd(),
      json
    })
    assert.deepEqual(
      JSON.parse(Buffer.concat(chunks).toString()),
      json ? clipboard : clipboard.result
    )
  }
} finally {
  process.stdout.write = stdout
  process.stderr.write = stderr
}

const daemon = `${legacy}d`
const diagnostic = `${daemon}_migration_`
const { require: loadTs } = await import('tsx/cjs/api')
const loadSource = (path) => loadTs(`../../../src/${path}.ts`, import.meta.url)
const claims = loadSource(`main/ssh/targets/ssh-target-${daemon}-claims`)
const describeBlocker = claims[`${daemon}TargetBlockerMessage`]
const blocker = {
  code: `${diagnostic}dependent_state`,
  dependencies: [{ kind: 'projects', count: 2 }]
}
const explanation = describeBlocker('host', blocker)
assert.match(explanation, /APIMes Studio/)
assert.match(explanation, /projects ×2/)
assert.match(
  describeBlocker('host', { code: `${diagnostic}direct_ssh_terminal_leases` }),
  /terminal/i
)
const restore = loadSource(`shared/${daemon}-migration/${daemon}-migration-terminal-restore-hints`)
const parseHints = restore[`parse${oldProduct}dMigrationTerminalRestoreHintsText`]
const invalid = `${diagnostic}terminal_restore_hints_not_json`
assert.throws(() => parseHints('{'), { message: invalid })
const { RuntimeClientError } = loadSource('cli/runtime/connection/types')
const { reportCliError, formatCliError } = loadSource('cli/output/cli-error')
const failure = new RuntimeClientError(blocker.code, explanation, { reason: invalid })
assert.equal(formatCliError(failure), explanation)
const originalLog = console.log
const lines = []
try {
  console.log = (line) => lines.push(line)
  reportCliError(failure, true)
} finally {
  console.log = originalLog
}
assert.equal(lines.length, 1)
assert.deepEqual(JSON.parse(lines[0]).error, {
  code: blocker.code,
  message: explanation,
  data: { reason: invalid }
})

const relay = loadSource('main/ssh/legacy-relay/cli/legacy-relay-cli-server')
const legacyServer = relay.createLegacyRelayCliServer({
  targetId: 'sample',
  remoteCliControl: () => true
})
const relayHelp = await legacyServer.cli({ argv: ['--help'] }, new AbortController().signal)
assert.match(relayHelp.stdout, /apimes orchestration check, inbox, send, ask and reply/)
assert.match(relayHelp.stdout, /apimes --help in a new terminal on this host/)
await assert.rejects(
  legacyServer.cli({ argv: ['orchestration', 'spawn'] }, new AbortController().signal),
  { message: relay.LEGACY_RELAY_CLI_UNSUPPORTED }
)
for (const message of [
  relayHelp.stdout,
  relay.LEGACY_RELAY_CLI_UNSUPPORTED,
  relay.LEGACY_RELAY_CLI_CONTROL_OFF
]) {
  assert.ok(!message.toLowerCase().includes(legacy))
  assert.match(message, /apimes in a new terminal|apimes --help in a new terminal/)
}

const pairing = loadSource('shared/remote-runtime/pairing/pairing')
const offer = {
  v: 2,
  endpoint: 'ws://127.0.0.1:41000/runtime',
  deviceToken: 'example',
  publicKeyB64: Buffer.alloc(32, 7).toString('base64'),
  scope: 'runtime'
}
const pairUrl = pairing.encodePairingOffer(offer)
assert.ok(pairUrl.startsWith('apimes-studio://pair?code='))
assert.deepEqual(pairing.parsePairingCode(pairUrl), offer)
assert.equal(pairing.parsePairingCodeDetailed(pairUrl).ok, true)
for (const url of [
  pairUrl.replace('apimes-studio', legacy),
  pairUrl.replace('://pair?', '://pairing?'),
  `prefix ${pairUrl}`
]) {
  assert.equal(pairing.parsePairingCodeDetailed(url).ok, false)
}

const { default: ts } = await import('typescript-api')
const toastFile = 'src/renderer/src/components/terminal-pane/errors/TerminalErrorToast.tsx'
function publicIssueLink(source) {
  const tree = ts.createSourceFile(toastFile, source, ts.ScriptTarget.Latest, true)
  const links = []
  function visitLink(node) {
    if (ts.isJsxOpeningElement(node) && node.tagName.getText(tree) === 'a') {
      const attrs = node.attributes.properties
      if (
        attrs.every(
          (a) =>
            ts.isJsxAttribute(a) &&
            ts.isStringLiteral(a.initializer) &&
            ['className', 'href', 'rel', 'referrerPolicy'].includes(a.name.getText(tree))
        )
      ) {
        links.push(attrs.find((a) => a.name.getText(tree) === 'href')?.initializer.text)
      }
    }
    ts.forEachChild(node, visitLink)
  }
  visitLink(tree)
  return links.length === 1 && links[0] === 'https://github.com/wtj-0527/apimes-studio/issues'
}
assert.ok(publicIssueLink(readFileSync(toastFile, 'utf8')))
for (const extra of ['?body=example', '#environment', '" onClick={submit} title="example']) {
  assert.ok(
    !publicIssueLink(
      `<a href="https://github.com/wtj-0527/apimes-studio/issues${extra}">Report</a>`
    )
  )
}
