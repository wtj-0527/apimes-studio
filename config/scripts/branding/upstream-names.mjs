import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import ts from 'typescript-api'

// Upstream's sites, storage names, dot files and header names in product code. A merge brings new ones in silently:
// a link to Orca's servers, or a file one side writes as ours and the other still reads as `.orca-…`.
const RULES = {
  // Orca's sites, repositories and mailbox.
  url: /(?:[\w-]+\.)*\bon?orca\.dev\b|\borca\.dev\b|\bstably\.ai\b|\bstablyai\/[\w-]+/i,
  // `orca:name` and `orca.name` keys: saved data, window events, locks.
  storage:
    /^orca[:.](?!(?:yaml|exe|cmd|d\.ts|dev)\b|(?:chat|hooks|panels)[.\s])[\w-]+(?:[.:][\w-]+)*/,
  // `.orca` folders and `.orca-…` / `.orcad-…` files.
  file: /(?:^|[/\\])\.orcad?(?![A-Za-z])[\w.-]*/,
  // `X-Orca-…` request and response headers.
  header: /^x-orca-[\w-]+/i
}
// These rename what they are given.
const RENAMING_CALLS =
  /^(?:applyApimes(?:Agent)?Brand|appKey|eitherAppName(?:End)?|orca(?:FileName|PartitionName|MarkerText|HeaderName)|readHook(?:Metadata)?Header|t|translate|withOrcaHomeDir)$/
const SKIPPED =
  /\.(?:test|test-fixtures?|fixture|spec)\.|-(?:test-)?fixtures?(?:-[\w-]+)?\.|fixture-|test-(?:fakes|support)|\/testing\/|\/component-fixtures\/|-eval\/|bundled-skill-guides/
// The files that define what the names become.
const DEFINITIONS =
  /^src\/shared\/branding\/apimes-(?:brand|cloud|legacy-machine|links|machine-names)\.ts$/

const EXCEPTIONS = 'config/scripts/branding/upstream-name-exceptions.json'

export function upstreamNameExceptions() {
  const path = fileURLToPath(new URL('./upstream-name-exceptions.json', import.meta.url))
  return JSON.parse(readFileSync(path, 'utf8'))
}

function renamed(node) {
  const parent = ts.isTemplateSpan(node.parent)
    ? node.parent.parent
    : ts.isTemplateExpression(node.parent)
      ? node.parent
      : node
  const owner = parent.parent
  return (
    (ts.isTaggedTemplateExpression(owner) && owner.tag.getText() === 'agentText') ||
    (ts.isCallExpression(owner) &&
      RENAMING_CALLS.test(owner.expression.getText().split('.').pop() ?? ''))
  )
}

/** `[rule, line, name]` for each upstream name `source` writes itself. */
export function upstreamNames(file, source) {
  if (
    !/^(?:src|mobile\/(?:src|app))\/.*\.[cm]?[jt]sx?$/.test(file) ||
    SKIPPED.test(file) ||
    DEFINITIONS.test(file) ||
    !/orca|stably/i.test(source)
  ) {
    return []
  }
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true)
  const found = []
  const visit = (node) => {
    if (
      (ts.isStringLiteralLike(node) ||
        ts.isTemplateHead(node) ||
        ts.isTemplateMiddle(node) ||
        ts.isTemplateTail(node)) &&
      !renamed(node)
    ) {
      for (const [rule, pattern] of Object.entries(RULES)) {
        const name = pattern.exec(node.text)?.[0].replace(/^[/\\]/, '')
        if (name) {
          found.push([rule, tree.getLineAndCharacterOfPosition(node.getStart()).line + 1, name])
        }
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(tree)
  return found
}

/** `file:line` of each of `lines` (`git grep -n` output) naming a cloud package by upstream's scope; ours is `@apimes-cloud`. */
export function upstreamPackageFindings(lines) {
  return lines.flatMap((entry) => {
    const [, file, line, text] = /^([^:]+):(\d+):(.*)$/.exec(entry) ?? []
    const name = /@orca-cloud\/[\w-]+/.exec(text ?? '')?.[0]
    return name ? [[file, Number(line), `upstream package name: ${name}`]] : []
  })
}

// Every tracked file, tests and lockfiles too: one unrenamed import fails the cloud build.
function packageNameLines() {
  const args = ['grep', '-nI', '@orca-cloud/', '--', '.', ':!docs', ':!config/scripts/branding']
  const { status, stdout, stderr } = spawnSync('git', args, { encoding: 'utf8' })
  if (status !== 0 && status !== 1) {
    throw new Error(`git grep failed: ${stderr}`)
  }
  return stdout.split('\n')
}

/** Names without a written reason, and reasons whose name is gone. */
export function upstreamNameFindings(sources) {
  // Each entry excuses the uses it was written for, one unless it ends in ` xN`: a later use of the
  // same name in the same file needs its own look. A `/*` entry covers a whole folder of example text.
  const allowed = new Map()
  for (const [rule, reasons] of Object.entries(upstreamNameExceptions())) {
    for (const uses of Object.values(reasons)) {
      for (const use of uses) {
        const [, name, count] = /^(.*?)(?: x(\d+))?$/.exec(use)
        allowed.set(`${rule} ${name}`, { use, left: Number(count ?? 1) })
      }
    }
  }
  const findings = []
  for (const [file, source] of sources) {
    for (const [rule, line, name] of upstreamNames(file, source)) {
      const key = [
        `${rule} ${file} ${name}`,
        `${rule} ${file.replace(/[^/]+$/, '*')} ${name}`
      ].find((candidate) => allowed.has(candidate))
      const entry = allowed.get(key)
      if (entry && (entry.left > 0 || key.includes('/* '))) {
        entry.left -= 1
      } else {
        findings.push([file, line, `upstream ${rule} name: ${name}`])
      }
    }
  }
  for (const [key, { use, left }] of allowed) {
    if (left > 0) {
      const rule = key.slice(0, key.indexOf(' '))
      findings.push([EXCEPTIONS, 1, `unused: ${rule} ${use}${left > 1 ? ` (${left} left)` : ''}`])
    }
  }
  return findings
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const files = execFileSync('git', ['ls-files', '-z', 'src', 'mobile/src', 'mobile/app'], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024
  })
    .split('\0')
    .filter((file) => /\.[cm]?[jt]sx?$/.test(file) && existsSync(file))
  const findings = [
    ...upstreamNameFindings(files.map((file) => [file, readFileSync(file, 'utf8')])),
    ...upstreamPackageFindings(packageNameLines())
  ]
  for (const [file, line, text] of findings) {
    console.error(file, line, text)
  }
  if (findings.length > 0) {
    console.error(
      "Use this app's own name (apimes-machine-names.ts, apimes-cloud.ts, appKey), or list it with its reason in config/scripts/branding/upstream-name-exceptions.json."
    )
    process.exitCode = 1
  }
}
