// The desktop's own save, hello, startup refs pass, poll and wake code, on its real store, against the
// real connector service over HTTP; only GitHub is faked.
import { createHmac, generateKeyPairSync, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { generateKeyPair, SignJWT } from 'jose'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Outbox } from '../../../cloud/apps/connector/src/outbox'
import { connector } from '../../../cloud/apps/connector/src/server'
import { parseAutomationEventTrigger } from '../../../src/cli/automations/automation-event-trigger-spec'
import { botPlaceMigrationOnHello } from '../../../src/main/automations/bot-automation-ref-migration'
import { BotHeldActions } from '../../../src/main/bots/bot-held-actions'
import { postConnectorAction } from '../../../src/main/connector-cloud/connector-actions'
import { ConnectorCloud } from '../../../src/main/connector-cloud/connector-cloud'
import { githubCloudClient } from '../../../src/main/connector-cloud/connector-github-cloud-client'
import { ConnectorGitHubInstallations } from '../../../src/main/connector-cloud/connector-github-installations'
import { connectorBots } from '../../../src/main/connector-cloud/connector-places'
import {
  connectorTriggers,
  runTriggerDelivery
} from '../../../src/main/connector-cloud/connector-triggers'
import {
  fakeMachine,
  fakeSeam
} from '../../../src/main/connector-cloud/fake-connector-seam.test-fixture'
import {
  closeTestStores,
  createStore,
  testState
} from '../../../src/main/persistence/persistence-test-harness'
import { ConnectorCloudLink } from '../../../src/main/runtime/agent-session/bots/connector-cloud-link'
import { RuntimeAutomationController } from '../../../src/main/runtime/integrations/automations/runtime-automation-controller'
import { EVENT_ONLY_SCHEDULE } from '../../../src/shared/automation-event-triggers'
import type { Automation } from '../../../src/shared/automations/automation-definition'
import { makeTestBot } from '../../../src/shared/bots/core/bot.test-fixture'

vi.mock('electron', () => ({
  app: { getPath: () => testState.dir },
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (plaintext: string) => Buffer.from(`encrypted:${plaintext}`, 'utf-8'),
    decryptString: (ciphertext: Buffer) => ciphertext.toString('utf-8').slice('encrypted:'.length)
  }
}))

const at = '2026-12-01T01:00:00Z'
const secret = 'local test key'.repeat(4)
const pem = generateKeyPairSync('rsa', { modulusLength: 2048 })
  .privateKey.export({ type: 'pkcs8', format: 'pem' })
  .toString()
const root = '/v1/connector/github'
const RUN = 'github.workflow_finished run=https://github.com/acme/app/actions/runs/55'
const permissions = {
  actions: 'read',
  deployments: 'read',
  vulnerability_alerts: 'read',
  secret_scanning_alerts: 'read'
}
vi.setConfig({ testTimeout: 60_000 })
const cleanups: (() => unknown)[] = []
beforeEach(() => {
  testState.dir = mkdtempSync(join(tmpdir(), 'connector-desktop-'))
})
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).toReversed()) {
    await cleanup()
  }
  await closeTestStores()
  rmSync(testState.dir, { recursive: true, force: true })
})

/** The connector service, and the GitHub behind it. */
async function startService() {
  const world = {
    installation: 10,
    login: 'acme',
    repositories: [{ id: 20, full_name: 'acme/app' }],
    /** Whether the service lists `refs` and `actions`, as the one before this did only with writes on. */
    takesRefs: true
  }
  const request: typeof fetch = async (url) => {
    const path = new URL(String(url)).pathname
    const installed = {
      id: world.installation,
      app_id: 123,
      suspended_at: null,
      account: { login: world.login, id: 5 },
      permissions
    }
    const answers: Record<string, object> = {
      '/login/oauth/access_token': { access_token: 'user' },
      '/user': { login: 'ada', id: 7 },
      '/user/installations': { total_count: 1, installations: [installed] },
      '/app': {
        permissions,
        events: ['workflow_run', 'deployment_status', 'dependabot_alert', 'secret_scanning_alert']
      },
      [`/app/installations/${world.installation}`]: installed,
      [`/app/installations/${world.installation}/access_tokens`]: {
        token: 'inst',
        expires_at: '2999-01-01T00:00:00Z'
      },
      [`/user/installations/${world.installation}/repositories`]: {
        total_count: world.repositories.length,
        repositories: world.repositories
      },
      ...Object.fromEntries(world.repositories.map((each) => [`/repositories/${each.id}`, each]))
    }
    if (path.endsWith('/collaborators/ada/permission')) {
      return Response.json({ permission: 'admin', user: { id: 7 } })
    }
    return answers[path] ? Response.json(answers[path]) : new Response(null, { status: 404 })
  }
  const { privateKey, publicKey } = await generateKeyPair('ES256')
  const db = new Outbox(':memory:')
  const server = connector(db, 'https://issuer', async () => publicKey, undefined, {
    appId: '123',
    slug: 'test-app',
    clientId: 'client',
    clientSecret: 'secret',
    secret,
    pem,
    origin: 'https://connector.apimes.com',
    github4: true,
    request
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a listening TCP server.
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  cleanups.push(() => {
    server.closeAllConnections()
    server.close()
    db.close()
  })
  const token = await new SignJWT({ purpose: 'connector-host', mid: randomUUID() })
    .setProtectedHeader({ alg: 'ES256' })
    .setIssuer('https://issuer')
    .setAudience('apimes-connector')
    .setSubject('7')
    .setIssuedAt()
    .setExpirationTime('5m')
    .sign(privateKey)
  const post = async (path: string, body: object) =>
    (
      await fetch(origin + path, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}` },
        body: JSON.stringify(body)
      })
    ).json()
  /** Connects GitHub through the real routes. */
  const link = async () => {
    const { authorizeUrl } = await post(`${root}/connect`, { v: 1 })
    const query = new URL(authorizeUrl).searchParams
    query.set('code', 'abc')
    const back = await fetch(`${origin}${root}/callback?${query}`, { redirect: 'manual' })
    const result = new URL(back.headers.get('location') ?? '').searchParams.get('t')
    expect(await post(`${root}/connect/redeem`, { v: 1, result })).toMatchObject({
      install: 'installed'
    })
  }
  /** The desktop's way in, which an older service answers without refs. */
  const fetchImpl: typeof fetch = async (input, init) => {
    const response = await fetch(input, init)
    if (world.takesRefs || !String(input).endsWith('/hello') || !response.ok) {
      return response
    }
    const hello: { features: string[] } = await response.json()
    const features = hello.features.filter((name) => name !== 'refs' && name !== 'actions')
    return Response.json({ ...hello, features })
  }
  const heard = (text: string) =>
    vi.waitFor(
      () =>
        expect(String(db.db.prepare('SELECT hello FROM hosts').get()?.hello ?? '')).toContain(text),
      5000
    )
  let sent = 0
  const send = async (event: string, payload: object) => {
    const raw = JSON.stringify({
      installation: { id: world.installation },
      sender: { login: 'ada', id: 7, type: 'User' },
      ...payload
    })
    const answer = await fetch(`${origin}${root}/webhook`, {
      method: 'POST',
      headers: {
        'x-github-event': event,
        'x-github-delivery': `d${sent++}`,
        'x-hub-signature-256': `sha256=${createHmac('sha256', secret).update(raw).digest('hex')}`
      },
      body: raw
    })
    expect(answer.status).toBe(202)
  }
  const finished = (id: number, attempt = 1) =>
    send('workflow_run', {
      action: 'completed',
      repository: world.repositories[0],
      workflow_run: {
        id,
        run_attempt: attempt,
        name: 'CI',
        conclusion: 'success',
        html_url: 'https://github.com/acme/app/actions/runs/55',
        updated_at: at
      }
    })
  const merged = (number: number, repository = world.repositories[0]) =>
    send('pull_request', {
      action: 'closed',
      number,
      repository,
      pull_request: { merged: true, title: 'Ship', closed_at: at }
    })
  await link()
  return { world, db, origin, token, fetchImpl, link, heard, send, finished, merged }
}
type Service = Awaited<ReturnType<typeof startService>>

/** One launch of the desktop on the profile in testState.dir; `quit` saves and closes it. */
async function launch(service: Service) {
  const { origin, token, world, heard } = service
  const store = createStore()
  if (!store.getBots().length) {
    store.updateSettings({ botsEnabled: true })
    store.saveBot(makeTestBot({ id: 'bot', name: 'Scout', folder: 'scout', github: {} }))
  }
  const woken: { id: string; event: string; place?: string | undefined }[] = []
  const seam = fakeSeam()
  const machine = fakeMachine(() => seam)
  const cloud = new ConnectorCloud({
    userDataPath: testState.dir,
    origin,
    machine,
    account: () => '7',
    isFenced: () => false,
    mintFor: () => async () => ({
      ok: true,
      value: { connectorToken: token, expiresAt: Date.parse('2999-01-01T00:00:00Z') }
    }),
    fetchImpl: service.fetchImpl
  })
  const installations = new ConnectorGitHubInstallations({
    account: () => '7',
    fetchState: () => githubCloudClient(cloud).githubState()
  })
  const unexpected = async () => {
    throw new Error('unexpected lookup')
  }
  const controller = new RuntimeAutomationController(store, {
    showRepo: unexpected,
    showManagedWorktree: unexpected
  })
  installations.onChange(() => machine.inputsChanged())
  machine.beforeFirstHello = () => installations.firstAnswer(5000)
  machine.bots = () => connectorBots(store, true, installations.ids(), cloud.cloudFeatures())
  machine.triggers = () => connectorTriggers(store.listAutomations())
  machine.runTrigger = (delivery) =>
    runTriggerDelivery(
      {
        automations: store.listAutomations(),
        bots: store.getBots(),
        webhook: () => false,
        run: async (id, event) => woken.push({ id, event: event.event, place: event.place }),
        ownPullRequest: async () => false
      },
      delivery
    )
  // As connector-cloud-install.ts wires the startup pass.
  machine.helloAnswered = botPlaceMigrationOnHello(
    {
      list: () => store.listAutomations(),
      update: async (id, patch, unchangedSince) => {
        await controller.update(id, patch, { unchangedSince })
        machine.inputsChanged()
      }
    },
    () => cloud.refResolver()
  )
  new ConnectorCloudLink(() => controller).connect(cloud, (b) =>
    installations.events(b, cloud.cloudFeatures())
  )
  cloud.connect()
  const quit = async () => {
    cloud.signOutStarted()
    await closeTestStores()
  }
  cleanups.push(() => cloud.signOutStarted())
  await vi.waitFor(() => expect(cloud.cloudFeatures()?.has('triggers.workflows')).toBe(true), 5000)
  await heard(`"workspaceId":"${world.installation}"`)

  const create = async (on: string) => {
    const made = await controller.create({
      name: 'Wait',
      prompt: 'Tell me',
      agentId: 'codex',
      bot: { botId: 'bot', runsIn: 'new', resultsTo: 'chat' },
      on: [parseAutomationEventTrigger(on)],
      // ast-grep-ignore: test-no-wall-clock -- a save checks the deadline against the real clock
      once: { by: Date.now() + 3_600_000 },
      ...EVENT_ONLY_SCHEDULE
    })
    machine.inputsChanged()
    await heard(made.id)
    return made
  }
  /** Which repositories the bot may use, as its Connectors settings save it. */
  const useRepos = async (repos: string[]) => {
    for (const bot of store.getBots()) {
      store.saveBot({ ...bot, github: { repos: { [world.installation]: repos } } })
    }
    machine.inputsChanged()
    await heard(`"repos":${JSON.stringify(repos)}`)
  }
  const saved = (id: string): Automation => controller.show(id)
  /** What woke the bot since the last call, once `count` did. */
  const wakes = async (count: number) => {
    await vi.waitFor(() => expect(woken).toHaveLength(count), 5000)
    return woken.splice(0)
  }
  return { cloud, controller, installations, create, saved, useRepos, wakes, quit }
}
async function desktop() {
  const service = await startService()
  return { ...service, ...(await launch(service)) }
}

it('saves a wait on a workflow run and wakes the bot when that run finishes', async () => {
  const { cloud, create, finished, wakes } = await desktop()
  // With writes off, the desktop is offered none: `set` is what it asks for before changing an issue.
  expect(cloud.cloudFeatures()?.has('set')).toBe(false)
  const made = await create(RUN)
  expect(made.on).toMatchObject([
    { run: '55', in: ['github:10:20'], names: { 'github:10:20': 'acme/app' } }
  ])
  await finished(54)
  await finished(55)
  expect(await wakes(1)).toEqual([{ id: made.id, event: 'workflow_finished', place: 'acme/app' }])
})

it('puts no approval in front of the owner for a GitHub write this service would not take', async () => {
  const { cloud } = await desktop()
  const items = vi.fn(() => {
    throw new Error('an item was opened')
  })
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a refused write reads only the list.
  const store = { list: async () => [] } as unknown as ConstructorParameters<
    typeof BotHeldActions
  >[0]
  const held = new BotHeldActions(store, items, async (request) => {
    const answer = await postConnectorAction(cloud, request, AbortSignal.timeout(5000))
    return answer.ok ? answer.value : { ok: false, refusal: 'unreachable', message: '' }
  })
  const write = { verb: 'post', ref: 'acme/app#5', args: { text: 'Hi' } }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a refused write reads only the bot's id.
  const writer = { bot: { id: 'bot' } } as Parameters<BotHeldActions['hold']>[0]
  expect(await held.hold(writer, write)).toMatchObject({
    ok: false,
    refusal: 'unsupported'
  })
  expect(items).not.toHaveBeenCalled()
})

it('saves and wakes on a finished deployment and on a security alert', async () => {
  const { world, create, send, wakes } = await desktop()
  const deploy = await create('github.deploy_finished in=https://github.com/acme/app')
  const alert = await create('github.security_alert in=acme/app')
  await send('deployment_status', {
    action: 'created',
    repository: world.repositories[0],
    deployment_status: { id: 1, state: 'success', environment: 'production', created_at: at },
    deployment: { id: 2, ref: 'main' }
  })
  expect(await wakes(1)).toMatchObject([{ id: deploy.id, event: 'deploy_finished' }])
  await send('secret_scanning_alert', {
    action: 'created',
    repository: world.repositories[0],
    alert: { number: 1, created_at: at, html_url: 'https://github.com/acme/app/security/1' }
  })
  expect(await wakes(1)).toMatchObject([{ id: alert.id, event: 'security_alert' }])
})

it('refuses a rule on a repository the bot cannot use, whichever way that is', async () => {
  const { world, send, create, controller, useRepos } = await desktop()
  world.repositories.push({ id: 21, full_name: 'acme/other' })
  await send('installation_repositories', {
    action: 'added',
    repositories_added: [world.repositories[1]]
  })
  await useRepos(['20'])
  const refused = async (repo: string) => {
    for (const on of [
      `github.pr_merged in=${repo}`,
      `github.workflow_finished run=https://github.com/${repo}/actions/runs/55`
    ]) {
      await expect(create(on)).rejects.toThrow(`${repo} isn't among the repositories`)
    }
  }
  // Connected here but not turned on for this bot; never connected; then removed.
  await refused('acme/other')
  await refused('someone/private')
  await create('github.pr_merged in=acme/app')
  await send('installation_repositories', {
    action: 'removed',
    repositories_removed: [world.repositories[0]]
  })
  await refused('acme/app')
  expect(controller.list()).toHaveLength(1)
})

it('saves by name what the service will not look up, and still wakes on it', async () => {
  const { cloud, create, merged, wakes } = await desktop()
  const pull = await create('github.ci_passed subject=acme/app#9')
  expect(pull.on).toMatchObject([{ subject: 'acme/app#9' }])
  const resolve = cloud.refResolver()!
  await expect(
    Promise.all(Array.from({ length: 61 }, () => resolve('bot', 'github', 'place', 'acme/app')))
  ).rejects.toThrow('Too many GitHub lookups')
  const made = await create('github.pr_merged in=acme/app')
  expect(made.on).toMatchObject([{ in: ['acme/app'] }])
  await merged(1)
  expect(await wakes(1)).toMatchObject([{ id: made.id }])
})

it('turns a saved name into a ref at the first launch that can, and keeps it through a rename, a reinstall and a transfer', async () => {
  const service = await startService()
  const { world, heard, send, link, finished, merged } = service
  // Saved by name against the service before this one, which took no refs.
  world.takesRefs = false
  const before = await launch(service)
  await expect(before.create(RUN)).rejects.toThrow('look up the run')
  const named = await before.create('github.pr_merged in=acme/app')
  expect(before.saved(named.id).on).toMatchObject([{ in: ['acme/app'] }])
  await merged(1)
  expect(await before.wakes(1)).toMatchObject([{ id: named.id }])
  await before.quit()

  world.takesRefs = true
  const after = await launch(service)
  await vi.waitFor(
    () =>
      expect(after.saved(named.id).on).toMatchObject([
        { id: named.on?.[0]?.id, in: ['github:10:20'], names: { 'github:10:20': 'acme/app' } }
      ]),
    5000
  )
  await heard('"in":["github:10:20"]')
  await merged(2)
  expect(await after.wakes(1)).toMatchObject([{ id: named.id }])
  const run = await after.create(RUN)
  await after.quit()

  // Back on the older service, what was saved as refs still wakes the bot.
  world.takesRefs = false
  const rolledBack = await launch(service)
  expect(rolledBack.saved(named.id).on).toMatchObject([{ in: ['github:10:20'] }])
  await merged(3)
  await finished(55, 1)
  expect((await rolledBack.wakes(2)).map((wake) => wake.id).sort()).toEqual(
    [named.id, run.id].sort()
  )
  await rolledBack.quit()

  world.takesRefs = true
  const { cloud, installations, wakes } = await launch(service)
  const resolve = cloud.refResolver()!
  const old = { ...world.repositories[0]! }
  world.repositories = [{ id: 20, full_name: 'acme/renamed' }]
  // The new name is known, and its events come, only once GitHub is connected again.
  const queued = () => service.db.db.prepare('SELECT count(*) n FROM deliveries').get()?.n
  const unnamed = queued()
  await finished(55, 2)
  expect(queued()).toBe(unnamed)
  await expect(resolve('bot', 'github', 'place', 'acme/renamed')).rejects.toThrow("isn't among")
  await service.link()
  await expect(resolve('bot', 'github', 'place', 'acme/renamed')).resolves.toMatchObject({
    ref: 'github:10:20'
  })
  await finished(55, 2)
  expect(await wakes(1)).toMatchObject([{ id: run.id, place: 'acme/renamed' }])
  await merged(4)
  expect(await wakes(1)).toMatchObject([{ id: named.id, place: 'acme/renamed' }])
  // An event from before the rename, come late, leaves the name.
  const settled = queued()
  await merged(5, old)
  expect(queued()).toBe(settled)
  await expect(resolve('bot', 'github', 'place', 'acme/app')).rejects.toThrow("isn't among")

  const moveTo = async (installation: number, login: string, name: string) => {
    await send('installation', {
      action: 'deleted',
      installation: { id: world.installation, permissions: {} }
    })
    Object.assign(world, { installation, login, repositories: [{ id: 20, full_name: name }] })
    await link()
    await installations.track('7', () => githubCloudClient(cloud).githubState())
    await heard(`"workspaceId":"${installation}"`)
  }
  await moveTo(11, 'acme', 'acme/renamed')
  await finished(55, 3)
  await wakes(1)
  await expect(resolve('bot', 'github', 'place', 'github:10:20')).resolves.toMatchObject({
    ref: 'github:11:20'
  })
  await moveTo(12, 'other', 'other/renamed')
  await finished(55, 4)
  expect(await wakes(1)).toMatchObject([{ place: 'other/renamed' }])
})
