import assert from 'node:assert/strict'
import { rawAgentTextCharacters, unnamedAgentText } from './agent-text-names.mjs'
import {
  appSentences,
  catalogEntries,
  chatAppSource,
  missingAppSentences
} from './app-sentences.mjs'
import { outputs, stale, translation, upstreamExample } from './audit-brand.mjs'
import { upstreamNameFindings, upstreamNames, upstreamPackageFindings } from './upstream-names.mjs'
import { mobileNativeNameFindings } from './audit-mobile-native-names.mjs'

function findings(source, file = 'page.tsx') {
  const values = []
  outputs(
    file,
    source,
    (_, value, identity) => {
      if (stale(value, identity) || upstreamExample(value)) {
        values.push(value)
      }
    },
    (_, message) => values.push(message)
  )
  return values
}

const metadataFile = 'src/main/native-chat/checkpoints/git/git-checkpoint-commit-metadata.ts'
const upstream = (source) =>
  upstreamNames(metadataFile, source).map(([rule, , name]) => [rule, name])
assert.deepEqual(upstream("open('https://relay.onorca.dev/x')"), [['url', 'relay.onorca.dev']])
assert.deepEqual(upstream("get('orca:graceMs'); get(appKey('graceMs'))"), [
  ['storage', 'orca:graceMs']
])
assert.deepEqual(
  upstream("join(dir, '.orca-task.json'); join(dir, orcaFileName('.orca-task.json'))"),
  [['file', '.orca-task.json']]
)
assert.deepEqual(upstream("read('orca.yaml') // https://orca.dev"), [])
// Assembled, so this file doesn't hold the names it checks for.
const header = (name) => `${'x-'}orca-${name}`
assert.deepEqual(
  upstream(`post({ '${header('version')}': v }); get(orcaHeaderName('${header('pane-key')}'))`),
  [['header', header('version')]]
)
// An exception covers the uses it was written for, not a new one of the same name beside them.
const slackFiles = 'src/cli/slack/slack-action-files.ts'
const slackUses = (count) =>
  upstreamNameFindings([[slackFiles, `headers.get('${header('file-size')}')\n`.repeat(count)]])
    .filter(([file]) => file === slackFiles)
    .map(([, line]) => line)
assert.deepEqual([slackUses(1), slackUses(2)], [[], [2]])

assert.equal(findings('const header = <GeneralSupportStarAction />').length, 1)
assert.equal(findings('const card = <GitHubStarBanner />').length, 1)
assert.equal(findings('const card = apimesShowsUpstreamCommunity() && <StarNagCard />').length, 0)
assert.equal(findings('new StarNagService(store, stats)').length, 1)
assert.equal(findings("win.webContents.send('star-nag:show', {})").length, 1)

// Example addresses and folders named after Orca: placeholders, translated copy and CLI help.
assert.deepEqual(
  findings(`
  const a = <Input placeholder={t('k', 'https://github.com/acme/orca-notes')} />
  const b = <Input placeholder="home.example.com:8443 or https://example.com/orca" />
  const c = <Input placeholder={t('k', 'https://github.com/acme/notes-plugin')} />
`),
  ['https://github.com/acme/orca-notes', 'home.example.com:8443 or https://example.com/orca']
)
assert.deepEqual(
  findings(
    `const spec = { examples: ['orca plugin install acme/orca-theme', 'orca search x --path ~/orca', 'orca plugin install acme/theme', 'writes .apimes-studio/types/orca/index.d.ts'] }`,
    'src/cli/specs/plugin-install.ts'
  ),
  ['/orca-theme', '/orca']
)
// Upstream's support mailbox, in translated copy, <Trans defaults> and locale files.
assert.deepEqual(
  findings(`
  const a = t('k', 'Email help@stably.ai')
  const b = <Trans i18nKey="k" defaults="Email <mail>help@stably.ai</mail>." />
  const c = <Trans i18nKey="k" defaults="Restart Orca, or contact APIMes support." />
`),
  ['Email help@stably.ai', 'Email <mail>help@stably.ai</mail>.']
)
assert.equal(stale(translation('k', '请联系 help@stably.ai。')), true)
// A rewritten address must name APIMes's site or stay whole, never mix the two.
assert.equal(
  translation('k', 'https://github.com/stablyai/orca-plugins.git'),
  'https://github.com/stablyai/orca-plugins.git'
)

assert.deepEqual(
  findings(`
  const prefix = "Or"
  const name = prefix + "ca"
  document.title = \`Open \${name}\`
  clipboard.writeText(["or", "ca pair --mobile"].join(""))
  toast.error("Update oRcA")
  const heading = <h1>Or{"ca"}</h1>
  const link = <a href={"https://github.com/stablyai/" + "orca/issues"}>Feedback</a>
`),
  [
    'Open Orca',
    'orca pair --mobile',
    'Update oRcA',
    'Orca',
    'https://github.com/stablyai/orca/issues'
  ]
)

assert.deepEqual(
  findings(`
  import type { OrcaWorkerApi } from 'orca/worker'
  const id = 'orca_session_id:abc'
  const source = 'https://github.com/stablyai/orca'
  clipboard.writeText(id)
  toast.error(t('status', 'Update Orca'))
  const link = <a href="https://github.com/stablyai/orca/issues/124">Reference</a>
`),
  []
)
// A mail sender shows as the name the chat gives it: only the app's reserved senders become its name.
assert.deepEqual(
  findings(`
  const NOTICE_SENDER = 'orca:notices'
  db.insertMessage({ from: 'orca:jobs', to, subject })
`),
  ['orca:notices', 'orca:jobs']
)
assert.deepEqual(
  findings(`
  const BOT_SIDE_CHAT_NOTICE_SENDER = 'orca:side-chat'
  db.insertMessage({ from: 'orca:automations', to, subject })
  const payload = { from: 'orca:unsent' }
`),
  []
)
assert.equal(
  translation('settings.uninstall.searchDescription', 'orca コマンド'),
  'apimes コマンド'
)
assert.equal(
  stale(
    translation(
      'auto.components.settings.PluginInstallDialog.localHelp',
      'apimes-studio-plugin.json / orca-plugin.json'
    )
  ),
  false
)
assert.equal(stale(translation('heading', 'orca-plugin.json')), true)
assert.equal(stale(translation('heading', 'Open oRcA')), true)
// Mail is shown as stored: the app's own mail must be written in its name where it is made.
assert.deepEqual(
  findings(`
  db.insertMessage({ from, to, subject: 'Task done', body: \`Orca: \${what} has ended.\` })
  const notice = { subject: \`Automation "\${name}" is blocked\`, body: 'Check: orca automations runs' }
`),
  ['Orca: ? has ended.', 'Check: orca automations runs']
)
assert.deepEqual(
  findings(`
  db.insertMessage({ from, to, ...appMailInOwnName({ subject: 'Task done', body: 'Orca: it ended.' }) })
  escalateWorkerFailure(db, dispatch, {
    describe: (task) => ({ subject: 'Stuck', body: \`Orca could not continue \${task}\` })
  })
  db.insertMessage({ from, to, subject: \`New item: \${verbatim(title)}\`, body: applyApimesAgentBrand('Run orca bot item show') })
`),
  []
)

assert.deepEqual(
  findings(`
 const key = 'CLAUDE_CODE_ENTRYPOINT'
 const prefix = 'or' + 'ca'
 const env = { [key]: prefix, [CLAUDE_ENTRYPOINT_ENV]: 'orca_cli' }
 process.env.CODEX_INTERNAL_ORIGINATOR_OVERRIDE = 'orca_desktop'
 const headers = { 'User-Agent': 'OrcaLinkPreview/1.0', originator: 'ORCA' }
 headers.set('user-agent', 'orca-lark-ws/1.0')
 headers['X-Other'] = 'user content'
 const params = { clientInfo: { name: 'orca-chat-naming', version: '1' } }
 const host = { userAgent: prefix + '/1' }
`),
  [
    'orca',
    'orca_cli',
    'orca_desktop',
    'OrcaLinkPreview/1.0',
    'ORCA',
    'orca-lark-ws/1.0',
    'orca-chat-naming',
    'orca/1'
  ]
)
assert.deepEqual(
  findings(`
 const clientInfo = {name: 'codex-tui', version}
 const env = { CLAUDE_CODE_ENTRYPOINT: 'sdk-ts' }
 const headers = { [orcaHeaderName('X-Orca-Agent-Hook-Token')]: token }
 const history = {name: 'orca_desktop', content:'Orca'}
 headers.set('User-Agent', userInput)
`),
  []
)

assert.deepEqual(
  findings(`
  const SETUP_COMPLETION_PREFIX = '__ORCA_SETUP_COMPLETE__:'
  const gitRelPath = 'orca/' + runner
  const screenshots = { dirName: 'orca-browser-screenshots' }
  writeToPty("orca status")
  mkdir(join(tmpdir(), '.orca-staging'))
  const warning = 'echo Orca setup failed'
`),
  [
    '__ORCA_SETUP_COMPLETE__:',
    'orca/?',
    'orca-browser-screenshots',
    'orca status',
    '.orca-staging',
    'echo Orca setup failed'
  ]
)
assert.deepEqual(
  findings(`
  const legacy = '__ORCA_SETUP_COMPLETE__:'
  scan(data.indexOf(legacy))
  const gitRelPath = orcaFileName('orca/') + runner
  writeToPty("apimes status")
  mkdir(join(tmpdir(), orcaFileName('orca-staging')))
  const screenshots = { dirName: 'apimes-studio-browser-screenshots' }
`),
  []
)

for (const suffix of [
  '-checkout-identity',
  '-port-scan-',
  '-history-cleanup-stamp.json',
  '-shell-ready',
  '-shell-exit:',
  ' checkpoint ref='
]) {
  assert.deepEqual(findings(`const marker = 'orca${suffix}'`), [`orca${suffix}`])
  assert.deepEqual(findings(`const marker = 'apimes-studio${suffix}'`), [])
}

for (const source of [
  'const scope = `orca_ptys_${id}.slice`',
  "const slice = 'orca_agents.slice'",
  'const endpoint = `\\\\\\\\.\\\\pipe\\\\orca-${pid}`',
  "join(root, 'Orca', 'install.lock')",
  "readFileSync(join(dir,'orca-plugin.json'))",
  'writeFile(join(root,legacyMachine.manifest),data)',
  "writeFile(legacyMachine['manifest'],data)",
  'const {manifest} = legacyMachine'
]) {
  assert.ok(
    findings(source, 'src/shared/plugins/declarative/testing/orca-testing.ts').length,
    source
  )
}
const profile = 'src/shared/branding/apimes-dev-profile.ts'
assert.deepEqual(findings('const previous=join(root,legacyMachine.dev)', profile), [])
assert.ok(findings('const previous=writeFile(join(root,legacyMachine.dev),data)', profile).length)
assert.deepEqual(findings("join(root,'APIMes Studio','install.lock')"), [])
assert.deepEqual(findings("const slice='apimes_studio_agents.slice'"), [])

assert.ok(findings("const trailer = 'Orca-Checkpoint-Lfs-Filters: '", metadataFile).length)
assert.ok(
  findings('function formatCheckpointCommitMessage(){return legacyMachine.filters}', metadataFile)
    .length
)
assert.deepEqual(
  findings("const trailer = 'APIMes-Studio-Checkpoint-Lfs-Filters: '", metadataFile),
  []
)

assert.ok(findings("export * from './apimes-legacy-machine'").length)
assert.ok(findings("export * as names from './apimes-legacy-machine.ts'").length)
assert.deepEqual(findings("export * from './apimes-machine-names'"), [])
assert.ok(findings("const script = 'echo $orca_foo'").length)
assert.ok(findings("const script = 'echo ${orca_foo}'").length)
assert.deepEqual(findings("const script = 'echo $apimes_studio_foo'"), [])

assert.ok(findings("join(home, 'Application Support', 'orca')").length)
assert.ok(findings("const root = 'orca/bundle-coordination'").length)
assert.deepEqual(findings("join(home, 'Application Support', 'apimes-studio')"), [])

const installer = 'src/main/updater/lifecycle/serve-supervisor-install-park.ts'
const exception = 'const record={...(dir !== current ? {apimesCompatibilityPark:true} : {})}'
assert.deepEqual(findings(exception, installer), [])
assert.ok(findings(exception, profile).length)
assert.ok(findings('const record={apimesCompatibilityPark:true}', installer).length)
assert.ok(
  findings('writeRecordDurably(bundleCoordinationDir(bundle,roots.alternate),record)', installer)
    .length
)

assert.ok(findings('dir = source', installer).length)
assert.deepEqual(
  findings(
    'for(const registration of await liveRegistrations(source, now())) {if(source !== current){dir = source}}',
    installer
  ),
  []
)

const serverLauncher = 'src/main/orcad/serve-startup/orcad-cli-launcher.ts'
for (const source of [
  'const names = new Set([cliInstallCommandName(process.platform), legacyMachine.slug])',
  'function prepareOrcadCliLauncher(){names.add(legacyMachine.linuxCli)}',
  'function prepareWindowsLauncher(){writeFile(join(binDir,legacyMachine.windowsCli),binary)}',
  'const APIMES_DAEMON_WINDOWS_CLI_LAUNCHER_CONFIG_FILENAME = legacyMachine.windowsLauncher'
]) {
  assert.ok(findings(source, serverLauncher).length)
}

const windowSource = 'src/main/window/window-title-status.ts'
assert.deepEqual(
  findings(
    `
  const formatFullWindowBaseTitle = key => key ? 'Orca' : translateMain('menu.windowTitleFormat', '{{title}} — Orca')
  const ports = { getAllBaseTitles: () => new Map([[MAIN_WINDOW_KEY, 'Orca']]) }
  const resolvedTitle = label ?? 'Orca'
  new BrowserWindow({ title: applyApimesBrand('Orca') })
`,
    windowSource
  ),
  ['Orca', 'Orca', 'Orca']
)
assert.deepEqual(
  findings(
    `
  const caption = 'Or' + 'ca Setup'
  new BrowserWindow({ title: caption })
  win.setProgress('Installing… Orca will reopen', null)
`,
    'src/main/updater/windows-bridge-onehop/finishing-window.ts'
  ),
  ['Orca Setup', 'Installing… Orca will reopen']
)

assert.deepEqual(
  findings('new BrowserWindow({ show: false, skipTaskbar: true }); new BaseWindow()', windowSource),
  ['BrowserWindow missing explicit title', 'BaseWindow missing explicit title']
)
assert.deepEqual(
  findings(
    'new BrowserWindow({ show: false }); new BrowserWindow({})',
    'src/main/browser/hidden-helper-window.ts'
  ),
  ['BrowserWindow missing explicit title']
)

// A reason the main process returns as data is caught until the catalog renames it.
const returned = appSentences(
  'worker.ts',
  `
  settle({ error: "The worker's chat was closed in Orca" })
  const next = \`Orca reached \${endpoint}, but it did not answer.\`
  const vague = { reason: \`Orca: \${why}\` }
  console.warn('Orca could not read the saved file')
  const title = translateMain('key', 'Open Orca to see this agent')
`
)
assert.deepEqual(returned.map(catalogEntries), [
  ["The worker's chat was closed in Orca"],
  ['Orca reached {{}}, but it did not answer.'],
  null
])
assert.deepEqual(
  returned.map(({ reason }) => reason),
  [true, false, true]
)
assert.deepEqual(
  missingAppSentences(new Map([['Orca is closing now', { file: 'a.ts', line: 1 }]]), []),
  [{ text: 'Orca is closing now', file: 'a.ts', line: 1 }]
)

// Words a chat app shows leave straight from their file, so there only applyApimesBrand() counts.
assert.equal(chatAppSource('src/main/telegram/telegram-prompt-format.ts'), true)
assert.equal(chatAppSource('src/main/telegram/telegram-action-refs.ts'), false)
assert.deepEqual(
  appSentences(
    'worker.ts',
    "send(applyApimesBrand('Answered in Orca')); send('Answer in Orca to continue.')"
  ).map(({ whole }) => whole),
  ['Answer in Orca to continue.']
)

// The upstream view type that broke the iPhone build after a sync, then the line that fixed it.
const phoneModules = 'mobile/modules'
const webShell = `${phoneModules}/apimes-mobile-web-shell`
const dismissZone = (view) =>
  `      Prop("chatDismissZone") { (view: ${view}, value: [String: Double]?) in`
const webShellModule = `${webShell}/ios/ApimesMobileWebShellModule.swift`
assert.deepEqual(mobileNativeNameFindings(webShellModule, dismissZone('OrcaMobileWebShellView')), [
  [1, 'OrcaMobileWebShellView']
])
assert.deepEqual(
  mobileNativeNameFindings(webShellModule, dismissZone('ApimesMobileWebShellView')),
  []
)
for (const [file, source] of [
  [`${webShell}/android/src/main/java/Shell.kt`, 'package expo.modules.orcamobilewebshell'],
  [`${webShell}/android/build.gradle`, "  namespace 'expo.modules.orcamobilewebshell'"],
  [`${webShell}/ios/ApimesMobileWebShell.podspec`, "  s.name = 'OrcaMobileWebShell'"],
  [`${webShell}/expo-module.config.json`, '    "modules": ["OrcaMobileWebShellModule"]'],
  [`${webShell}/src/index.ts`, "requireNativeModule('OrcaMobileWebShell')"],
  [`${webShell}/ios/OrcaView.swift`, 'import UIKit'],
  ['mobile/plugins/share/Share.swift', 'let view = OrcaShareView()'],
  // A permitted name excuses neither the rest of its line nor another file.
  [
    `${webShell}/ios/MobileWebShellInteractiveKeyboardDismiss.swift`,
    `eval("--orca-live-kb-inset", OrcaView.self)`
  ],
  [webShellModule, 'eval("--orca-live-kb-inset")'],
  // The crash module's exception stops at its own folder.
  [`${phoneModules}/orca-crash-capture-next/ios/Crash.swift`, 'import UIKit'],
  [webShellModule, 'OrcaCrashCaptureModule.self'],
  [`${phoneModules}/orca-crash-capture/ios/Crash.swift`, 'let title = "Orca stopped"']
]) {
  assert.equal(mobileNativeNameFindings(file, source).length, 1, `${file}: ${source}`)
}
for (const [file, source] of [
  [
    `${phoneModules}/orca-crash-capture/ios/OrcaCrashCaptureModule.swift`,
    'Name("OrcaCrashCapture")'
  ],
  [webShellModule, '    // Orca is backgrounded here.'],
  [webShellModule, 'if code == NSURLErrorCancelled {']
]) {
  assert.deepEqual(mobileNativeNameFindings(file, source), [], `${file}: ${source}`)
}

// Text for an agent, a chat or a notification has no exit that renames it. The first two are the
// automation line and the unanswered-question hint that reached people as "Orca".
const agentFile = 'src/main/bots/requests/bot-request-view.ts'
const unnamed = (source, file = agentFile) => unnamedAgentText(file, source).map(({ text }) => text)
for (const source of [
  "const source = auto ? '[Orca sent this automation run. No person sent a new message.]' : null",
  'const say = (what) => `Its answer was not posted; tell someone Orca cannot name that ${what}`',
  "export const LINE = 'Orca is waiting'",
  "const ask = () => ['Reply with', '`orca bot reply`'].join(' ')",
  'const line = (who) => agentText`${`Orca heard ${who}`}`',
  "const title = () => ({ title: 'ORCA', body: '' })"
]) {
  assert.equal(unnamed(source).length, 1, source)
}
for (const source of [
  'const say = (what) => agentText`tell someone Orca cannot name that ${what}`',
  "const say = () => applyApimesAgentBrand('Orca is waiting')",
  "const LINE = 'Orca is waiting'\nconst say = () => applyApimesAgentBrand(LINE)",
  "throw new Error('Orca could not read it')",
  "console.warn('Orca could not read it')"
]) {
  assert.deepEqual(unnamed(source), [], source)
}
// A bracket line is an agent's or its terminal's in any file; other text there has its own checks.
assert.equal(
  unnamed("const cut = '[Orca: output cut]'", 'src/shared/tool-output-limits.ts').length,
  1
)
assert.deepEqual(unnamed("const cut = 'Orca cut it'", 'src/shared/tool-output-limits.ts'), [])

const rawCharacters = (source) => rawAgentTextCharacters(agentFile, source).map(({ text }) => text)
assert.deepEqual(rawCharacters('const via = (who) => agentText`${who} · written by Orca`'), [
  'write · as \\u00b7 in agentText'
])
// Escaped, or in a value or plain template the bundler escapes itself.
assert.deepEqual(rawCharacters("const via = agentText`${'·'} \\u00b7 ${`—`} Orca` + `—`"), [])

// The cloud test import that upstream added and the sync left as it was.
const cloudTest = 'cloud/packages/connector-contract/src/event-messages.test.ts:1:'
assert.deepEqual(
  upstreamPackageFindings([
    `${cloudTest}import { OpaqueIdSchema } from '@orca-cloud/push-contract'`,
    `${cloudTest}import { OpaqueIdSchema } from '@apimes-cloud/push-contract'`,
    ''
  ]).map(([file, line]) => [file, line]),
  [['cloud/packages/connector-contract/src/event-messages.test.ts', 1]]
)
