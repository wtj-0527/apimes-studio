import assert from 'node:assert/strict'
import { outputs, stale, translation } from './audit-brand.mjs'

function findings(source) {
  const values = []
  outputs('page.tsx', source, (_, value) => {
    if (stale(value)) {
      values.push(value)
    }
  })
  return values
}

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
assert.equal(
  translation('settings.uninstall.searchDescription', 'orca コマンド'),
  'apimes コマンド'
)
assert.equal(
  stale(translation('auto.components.settings.PluginInstallDialog.localHelp', 'orca-plugin.json')),
  false
)
assert.equal(stale(translation('heading', 'orca-plugin.json')), true)
assert.equal(stale(translation('heading', 'Open oRcA')), true)
