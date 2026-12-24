import { readFileSync } from 'node:fs'
import { posix } from 'node:path'
import { parse } from 'yaml'
import { expect, it } from 'vitest'

const workflow = (name) => parse(readFileSync(`.github/workflows/${name}.yml`, 'utf8'))
const release = workflow('apimes-release')

// Only exclude an unconditional veto. Unknown conditions count as reachable.
function releaseOnly(condition = '') {
  const guard = condition.replace(/^\$\{\{|\}\}$/g, '').trim()
  return !guard.includes('||') && /^!inputs\.test_package(?:$| && )/.test(guard)
}

it('leaves test packages no release, tag, staging, or asynchronous notarization path', () => {
  expect(release.on.workflow_dispatch.inputs.test_package).toMatchObject({
    type: 'boolean',
    default: false
  })
  expect(release.concurrency).toBeUndefined()
  expect(release.permissions).toEqual({ contents: 'read', actions: 'read' })
  const reachable = Object.entries(release.jobs).filter(([, job]) => !releaseOnly(job.if))
  expect(reachable.map(([name]) => name).sort()).toEqual([
    'linux',
    'macos',
    'meta',
    'server',
    'template',
    'windows'
  ])
  for (const [name, job] of reachable) {
    expect(job.permissions).toBeUndefined()
    if (job.concurrency) {
      expect(job.concurrency.group).toContain(`inputs.test_package && 'apimes-test-${name}-'`)
    }
    const steps = (job.steps ?? []).filter((step) => !releaseOnly(step.if))
    expect(JSON.stringify(steps)).not.toMatch(
      /gh (release|workflow)|git (push|tag)|publish-download-site|publish_stable_release|release-upload|download\.apimes\.com|--no-wait|notary\.json|mac-updater|latest[^ ]*\.yml|stable\.yml|secrets\.R2_/
    )
    if (!['linux', 'windows', 'macos'].includes(name)) {
      continue
    }
    const builder = steps.find((step) => step.run?.includes('pnpm exec electron-builder'))
    expect(builder.env.APIMES_STUDIO_TEST_PACKAGE).toBe('${{ inputs.test_package }}')
    for (const line of builder.run
      .split('\n')
      .filter((line) => line.includes('electron-builder --config'))) {
      expect(line).toContain('--publish never')
    }
    const artifacts = steps.filter(
      (step) => step.uses?.startsWith('actions/upload-artifact') && step.if !== 'failure()'
    )
    expect(artifacts).toHaveLength(1)
    expect(artifacts[0].with).toMatchObject({
      name: `apimes-studio-test-${name}`,
      'retention-days': 7
    })
    expect(artifacts[0].with.path).not.toMatch(/updater|integrity|runtime|notary/)
  }
  expect(release.jobs.macos.if).toContain(
    "inputs.test_package || needs.meta.outputs.nightly != 'true' || vars.APIMES_STUDIO_LINUX_RUNS_ON == ''"
  )
  const notarize = release.jobs.macos.steps.find(
    (step) => step.run?.includes('notarytool submit') && !releaseOnly(step.if)
  )
  expect(notarize.if).toBe('inputs.test_package')
  expect(notarize.run).toContain('--wait')
  expect(notarize.run).toContain('stapler validate')
  expect(release.jobs.template.uses).toBe('./.github/workflows/node-server-tests.yml')
  expect(release.jobs.template.with.build_template).toBe(true)
  expect(release.jobs.server.with.ref).toBe('${{ github.sha }}')
  for (const build of [workflow('node-server-tests'), workflow('orca-server-artifact')]) {
    expect(build.concurrency.group).toContain('github.run_id')
    expect(JSON.stringify(build)).not.toMatch(
      /"contents":"write"|"actions":"write"|gh release|git (push|tag)|publish-download-site|publish_stable_release|release-upload|notarytool/
    )
  }
  expect(release.jobs.server.uses).toBe('./.github/workflows/orca-server-artifact.yml')
  const server = workflow('orca-server-artifact')
  expect(server.permissions.contents).toBe('read')
  const archives = server.jobs.package.steps.find((step) =>
    step.with?.name?.startsWith('apimes-studio-server-linux-')
  )
  expect(archives.with['retention-days']).toBe(7)
})

it('requires explicit status checks downstream of conditional release jobs', () => {
  function hasConditionalAncestor(job) {
    return [job.needs ?? []].flat().some((name) => {
      const parent = release.jobs[name]
      return parent.if !== undefined || hasConditionalAncestor(parent)
    })
  }

  for (const [name, job] of Object.entries(release.jobs)) {
    if (hasConditionalAncestor(job)) {
      const expression = (job.if ?? '').replace(/'(?:[^']|'')*'/g, '')
      expect(expression, name).toMatch(/\b(?:always|cancelled|failure|success)\s*\(\s*\)/i)
    }
  }
})

it('checks out release scripts and their relative imports before publication', () => {
  for (const name of [
    'mobile-android-release',
    'mobile-ios-release',
    'mobile-ios-published',
    'apimes-release',
    'apimes-mac-notarize',
    'apimes-mac-queue',
    'release-windows-azure-twin'
  ]) {
    for (const [id, job] of Object.entries(workflow(name).jobs)) {
      const checkout = job.steps?.find((step) => step.with?.['sparse-checkout'])?.with
      if (!checkout) {
        continue
      }
      const cone = checkout['sparse-checkout-cone-mode'] !== false
      const paths = checkout['sparse-checkout']
        .trim()
        .split(/\s+/)
        .map((path) => path.replace(/^\/|\/$/g, ''))
      const files = new Set()
      for (const step of job.steps) {
        const cwd = step['working-directory'] ?? job.defaults?.run?.['working-directory'] ?? '.'
        const scripts = /(?:\$GITHUB_WORKSPACE\/)?[\w./-]+\.(?:[cm]?[jt]s|sh|ps1)\b/g
        const commands = (step.run ?? '').replace(/^\s*#.*$/gm, '')
        for (const [script] of commands.matchAll(scripts)) {
          const path = script.replace(/^\$GITHUB_WORKSPACE/, '/')
          files.add(posix.resolve('/', cwd, path).slice(1))
        }
      }

      for (const file of files) {
        // Cone mode also checks out files directly inside each ancestor directory.
        const included = paths.some(
          (path) =>
            file === path ||
            file.startsWith(`${path}/`) ||
            (cone && (posix.dirname(file) === '.' || path.startsWith(`${posix.dirname(file)}/`)))
        )
        expect(included, `${name}/${id} needs ${file}`).toBe(true)
        const imports = /\b(?:from\s*|(?:import|require)\s*\(?\s*)['"](\.[^'"]+)['"]/g
        for (const [, dependency] of readFileSync(file, 'utf8').matchAll(imports)) {
          files.add(posix.join(posix.dirname(file), dependency))
        }
      }
    }
  }
})
