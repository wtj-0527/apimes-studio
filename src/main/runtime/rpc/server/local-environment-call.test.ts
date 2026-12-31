// @orca-isolated-worker
import '../../../../shared/remote-runtime/host-store/environment-store-worker-test-fixture'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { getPreferredPairedRuntimeConnection } from '../../../../shared/remote-runtime/host-catalog/runtime-environments'
import {
  addEnvironmentFromPairingCode,
  removeEnvironment
} from '../../../../shared/remote-runtime/host-store/runtime-environment-store'
import { LOCAL_ENVIRONMENT_CALL } from '../../../../shared/remote-runtime/rpc/local-environment-call'
import { runtimeEnvironmentConnectionPairingKey } from '../../environments/connections/runtime-environment-capability-evidence'
import { sharedControlConnections } from '../../environments/connections/runtime-environment-connection-caches'
import { OrcaRuntimeService } from '../../orca-runtime'
import { defineMethod } from '../core'
import { PAIRING_METHODS } from '../methods/pairing/pairing'
import { startHostOverRelay } from '../testing/relay-runtime-host.test-fixtures'
import { OrcaRuntimeRpcServer } from './runtime-rpc'

const cleanups: (() => Promise<void> | void)[] = []
afterEach(async () => {
  vi.unstubAllEnvs()
  for (const cleanup of cleanups.splice(0).toReversed()) {
    await cleanup()
  }
})

class LocalServer extends OrcaRuntimeRpcServer {
  tryForward(fields: Record<string, unknown>): Promise<unknown> {
    const request = JSON.stringify({
      id: 'request',
      authToken: this.parts.metadata['options'].authToken,
      method: LOCAL_ENVIRONMENT_CALL,
      ...fields
    })
    return new Promise((resolve) => {
      void this.parts.lifecycle['host'].localRequests.receive(request, (reply) =>
        resolve(JSON.parse(reply))
      )
    })
  }
}

it('keeps paired forwarding out of restricted calls and the desktop consent receipt out of CLI status', async () => {
  const root = mkdtempSync(join(tmpdir(), 'paired-cli-'))
  cleanups.push(() => rmSync(root, { recursive: true, force: true }))
  const server = new LocalServer({
    runtime: new OrcaRuntimeService(),
    userDataPath: root,
    methods: []
  })
  await server.start()
  cleanups.push(() => server.stop())
  const remote = new OrcaRuntimeService()
  const host = await startHostOverRelay(cleanups, {
    runtime: remote,
    methods: [
      ...PAIRING_METHODS,
      defineMethod({
        name: 'status.get',
        permission: 'workspace',
        share: 'not-shared',
        callers: { phone: 'refused', teammate: 'accountWide' },
        params: null,
        handler: () => ({ runtimeProtocolVersion: 3, agentCliReceiptToken: 'desktop-only' })
      })
    ]
  })
  const environment = await addEnvironmentFromPairingCode(root, {
    name: 'fixture',
    pairingCode: '',
    desktop: {
      id: randomUUID(),
      grantId: randomUUID(),
      hostPublicKeyB64: host.connection.hostPublicKeyB64
    }
  })
  sharedControlConnections.set(environment.id, {
    connection: host.link,
    pairingKey: runtimeEnvironmentConnectionPairingKey(
      getPreferredPairedRuntimeConnection(environment)
    ),
    answeredAt: () => null
  })
  cleanups.push(() => {
    sharedControlConnections.delete(environment.id)
  })
  await host.link.request('status.get', undefined, 5000)
  const params = {
    method: 'status.get',
    environmentId: environment.id,
    revision: environment.pairingRevision ?? environment.createdAt,
    timeoutMs: 5000
  }
  await expect(host.link.request(LOCAL_ENVIRONMENT_CALL, params, 5000)).resolves.toMatchObject({
    ok: false,
    error: { code: 'forbidden' }
  })
  await expect(server.tryForward({ params, authToken: 'invalid' })).resolves.toMatchObject({
    ok: false,
    error: { code: 'unauthorized' }
  })
  for (const fields of [
    { plugin: { id: 'plugin' } },
    { callerScope: { kind: 'bot-share' } },
    { callerScope: { kind: 'runtime-paired' } },
    { executionHost: 'runtime:third' }
  ]) {
    await expect(server.tryForward({ params, ...fields })).resolves.toMatchObject({
      ok: false,
      error: { code: 'forbidden' }
    })
  }
  const status = await server.tryForward({ params })
  expect(status).toMatchObject({
    ok: true,
    result: {
      response: {
        ok: true,
        _meta: { runtimeId: remote.parts.host.getRuntimeId() },
        result: { runtimeProtocolVersion: 3 }
      }
    }
  })
  expect(status).not.toHaveProperty('result.response.result.agentCliReceiptToken')
  await removeEnvironment(root, environment.id)
  await expect(server.tryForward({ params })).resolves.toMatchObject({
    ok: false,
    error: { code: 'remote_runtime_unavailable' }
  })
})
