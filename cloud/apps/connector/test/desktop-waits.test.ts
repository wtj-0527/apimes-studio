// The desktop's own save, hello, poll and wake code against this service over HTTP; only GitHub is faked.
import { createHmac, generateKeyPairSync, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { generateKeyPair, SignJWT } from 'jose'
import { afterEach, expect, it, vi } from 'vitest'
import { parseAutomationEventTrigger } from '../../../../src/cli/automations/automation-event-trigger-spec'
import { BotHeldActions } from '../../../../src/main/bots/bot-held-actions'
import { migrateBotAutomationPlaces } from '../../../../src/main/automations/bot-automation-ref-migration'
import { postConnectorAction } from '../../../../src/main/connector-cloud/connector-actions'
import { ConnectorCloud } from '../../../../src/main/connector-cloud/connector-cloud'
import { githubCloudClient } from '../../../../src/main/connector-cloud/connector-github-cloud-client'
import { ConnectorGitHubInstallations } from '../../../../src/main/connector-cloud/connector-github-installations'
import { connectorBots } from '../../../../src/main/connector-cloud/connector-places'
import {
  connectorTriggers,
  runTriggerDelivery
} from '../../../../src/main/connector-cloud/connector-triggers'
import {
  fakeMachine,
  fakeSeam
} from '../../../../src/main/connector-cloud/fake-connector-seam.test-fixture'
import { ConnectorCloudLink } from '../../../../src/main/runtime/agent-session/bots/connector-cloud-link'
import { RuntimeAutomationController } from '../../../../src/main/runtime/integrations/automations/runtime-automation-controller'
import type { Automation } from '../../../../src/shared/automations/automation-definition'
import { connector } from '../src/server.js'
import { Outbox } from '../src/outbox.js'

const at = '2026-12-01T01:00:00Z'
const secret = 'local test key'.repeat(4)
const pem = generateKeyPairSync('rsa', { modulusLength: 2048 })
  .privateKey.export({ type: 'pkcs8', format: 'pem' })
  .toString()
const root = '/v1/connector/github'
vi.setConfig({ testTimeout: 60_000 })
const cleanups: (() => unknown)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).toReversed()) {
    await cleanup()
  }
})

/** A signed-in desktop with one bot on GitHub, connected through the real routes. */
async function desktop() {
  const world = {
    installation: 10,
    login: 'acme',
    repositories: [{ id: 20, full_name: 'acme/app' }]
  }
  const permissions = {
    actions: 'read',
    deployments: 'read',
    vulnerability_alerts: 'read',
    secret_scanning_alerts: 'read'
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
      }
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
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const userDataPath = mkdtempSync(join(tmpdir(), 'connector-desktop-'))
  cleanups.push(() => {
    server.closeAllConnections()
    server.close()
    db.close()
    rmSync(userDataPath, { recursive: true, force: true })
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
  await link()

  const bot = {
    id: 'bot',
    name: 'Scout',
    agent: 'claude',
    folder: 'scout',
    folderWorkspaceId: 'folder',
    members: [],
    paused: false,
    github: {},
    slack: null,
    linear: null
  }
  const automations: Automation[] = []
  const woken: { id: string; event: string; place?: string | undefined }[] = []
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only what a bot automation's save reads.
  const store = {
    getSettings: () => ({ botsEnabled: true }),
    getBots: () => [bot],
    listAutomations: () => automations,
    createAutomation: (input: object) => {
      const made = { ...input, id: randomUUID(), enabled: true, missedRunGraceMinutes: 60 }
      automations.push(made as unknown as Automation)
      machine.inputsChanged()
      return made
    },
    flushPendingOrThrowAsync: async () => {}
  } as unknown as ConstructorParameters<typeof RuntimeAutomationController>[0]
  const seam = fakeSeam()
  const machine = fakeMachine(() => seam)
  const cloud = new ConnectorCloud({
    userDataPath,
    origin,
    machine,
    account: () => '7',
    isFenced: () => false,
    mintFor: () => async () => ({
      ok: true,
      value: { connectorToken: token, expiresAt: Date.now() + 300_000 }
    }),
    fetchImpl: fetch
  })
  const installations = new ConnectorGitHubInstallations({
    account: () => '7',
    fetchState: () => githubCloudClient(cloud).githubState()
  })
  installations.onChange(() => machine.inputsChanged())
  machine.beforeFirstHello = () => installations.firstAnswer(5000)
  machine.bots = () =>
    connectorBots({ getBots: () => [bot] } as never, true, installations.ids(), cloud.cloudFeatures())
  machine.triggers = () => connectorTriggers(automations)
  machine.runTrigger = (delivery) =>
    runTriggerDelivery(
      {
        automations,
        bots: [bot],
        webhook: () => false,
        run: async (id, event) => woken.push({ id, event: event.event, place: event.place }),
        ownPullRequest: async () => false
      },
      delivery
    )
  const controller = new RuntimeAutomationController(store, {} as never)
  new ConnectorCloudLink(() => controller as never).connect(cloud, (b) =>
    installations.events(b, cloud.cloudFeatures())
  )
  cloud.connect()
  cleanups.push(() => cloud.signOutStarted())
  const heard = (text: string) =>
    vi.waitFor(
      () =>
        expect(
          String(db.db.prepare('SELECT hello FROM hosts').get()?.hello ?? '')
        ).toContain(text),
      5000
    )
  await vi.waitFor(() => expect(cloud.cloudFeatures()?.has('triggers.workflows')).toBe(true), 5000)
  await heard('"workspaceId":"10"')

  const create = async (on: string, name = 'Wait') => {
    const made = await controller.create({
      name,
      prompt: 'Tell me',
      bot: { botId: 'bot', runsIn: 'home' },
      on: [parseAutomationEventTrigger(on)],
      once: { by: Date.now() + 3_600_000 },
      rrule: '',
      dtstart: Date.now()
    } as never)
    await heard(made.id)
    return made
  }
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
        updated_at: new Date().toISOString()
      }
    })
  /** What woke the bot since the last call, once `count` did. */
  const wakes = async (count: number) => {
    await vi.waitFor(() => expect(woken).toHaveLength(count), 5000)
    return woken.splice(0)
  }
  return {
    world, db, cloud, controller, automations, installations, machine,
    link, create, send, finished, wakes, heard
  }
}
const RUN = 'github.workflow_finished run=https://github.com/acme/app/actions/runs/55'

it('saves a wait on a workflow run and wakes the bot when that run finishes', async () => {
  const { cloud, create, finished, wakes } = await desktop()
  // With writes off, the desktop is offered none: `set` is what it asks for before changing an issue.
  expect(cloud.cloudFeatures()?.has('set')).toBe(false)
  const made = await create(RUN)
  expect(made.on).toMatchObject([{ run: '55', in: ['github:10:20'], names: { 'github:10:20': 'acme/app' } }])
  await finished(54)
  await finished(55)
  expect(await wakes(1)).toEqual([{ id: made.id, event: 'workflow_finished', place: 'acme/app' }])
})

it('puts no approval in front of the owner for a GitHub write this service would not take', async () => {
  const { cloud } = await desktop()
  const items = vi.fn(() => {
    throw new Error('an item was opened')
  })
  const held = new BotHeldActions(
    { list: async () => [] } as never,
    items,
    async (request) => {
      const answer = await postConnectorAction(cloud, request, AbortSignal.timeout(5000))
      return answer.ok ? answer.value : { ok: false, refusal: 'unreachable', message: '' }
    }
  )
  const write = { verb: 'post', ref: 'acme/app#5', args: { text: 'Hi' } }
  expect(await held.hold({ bot: { id: 'bot' } } as never, write)).toMatchObject({
    ok: false,
    refusal: 'unsupported'
  })
  expect(items).not.toHaveBeenCalled()
})

it('saves and wakes on a finished deployment and on a security alert', async () => {
  const { world, create, send, wakes } = await desktop()
  const deploy = await create('github.deploy_finished in=https://github.com/acme/app')
  const alert = await create('github.security_alert in=acme/app')
  const [repository] = world.repositories
  await send('deployment_status', {
    action: 'created',
    repository,
    deployment_status: { id: 1, state: 'success', environment: 'production', created_at: at },
    deployment: { id: 2, ref: 'main' }
  })
  expect(await wakes(1)).toMatchObject([{ id: deploy.id, event: 'deploy_finished' }])
  await send('secret_scanning_alert', {
    action: 'created',
    repository,
    alert: { number: 1, created_at: at, html_url: 'https://github.com/acme/app/security/1' }
  })
  expect(await wakes(1)).toMatchObject([{ id: alert.id, event: 'security_alert' }])
})

it('still saves a rule on one pull request by its name, and says why a place cannot be used', async () => {
  const { create, send } = await desktop()
  const made = await create('github.ci_passed subject=acme/app#9')
  expect(made.on).toMatchObject([{ subject: 'acme/app#9' }])
  await expect(create(RUN.replace('acme/app', 'someone/private'))).rejects.toThrow(
    "someone/private isn't among the repositories"
  )
  await send('installation', {
    action: 'deleted',
    installation: { id: 10, permissions: {} },
    repository: undefined
  })
  await expect(create(RUN)).rejects.toThrow('connect GitHub again')
})

it('matches a rule before and after its repository name becomes a ref, and after a rename, a reinstall and a transfer', async () => {
  const { world, cloud, automations, machine, installations, link, create, send, finished, wakes, heard } =
    await desktop()
  const made = await create(RUN)
  const rule = made.on?.[0]
  if (!rule || !('in' in rule)) {
    throw new Error('missing rule')
  }
  // As a desktop saved it before this service took refs.
  rule.in = ['acme/app']
  machine.inputsChanged()
  await heard('"in":["acme/app"]')
  await finished(55, 1)
  await wakes(1)

  const resolve = cloud.refResolver()
  if (!resolve) {
    throw new Error('no resolver')
  }
  const host = {
    list: () => automations,
    update: async (id: string, patch: object) => {
      Object.assign(automations.find((entry) => entry.id === id) ?? {}, patch)
      machine.inputsChanged()
    }
  }
  expect(await migrateBotAutomationPlaces(host, resolve)).toBe(1)
  await heard('"in":["github:10:20"]')
  await finished(55, 2)
  await wakes(1)

  world.repositories = [{ id: 20, full_name: 'acme/renamed' }]
  await finished(55, 3)
  expect(await wakes(1)).toMatchObject([{ place: 'acme/renamed' }])
  await expect(resolve('bot', 'github', 'place', 'acme/renamed')).resolves.toMatchObject({
    ref: 'github:10:20'
  })

  const moveTo = async (installation: number, login: string, name: string) => {
    await send('installation', { action: 'deleted', installation: { id: world.installation, permissions: {} } })
    Object.assign(world, { installation, login, repositories: [{ id: 20, full_name: name }] })
    await link()
    await installations.track('7', () => githubCloudClient(cloud).githubState())
    await heard(`"workspaceId":"${installation}"`)
  }
  await moveTo(11, 'acme', 'acme/renamed')
  await finished(55, 4)
  await wakes(1)
  await expect(resolve('bot', 'github', 'place', 'github:10:20')).resolves.toMatchObject({
    ref: 'github:11:20'
  })
  await moveTo(12, 'other', 'other/renamed')
  await finished(55, 5)
  expect(await wakes(1)).toMatchObject([{ place: 'other/renamed' }])
})
