import { expect, it, vi } from 'vitest'
import { DIAGNOSTICS_METHODS } from './diagnostics'
import type { RpcContext } from '../../core'
import { denyRpcMethodForCaller } from '../../callers/rpc-caller-scope'
import { OutputVolumeParams } from '../../../../../shared/diagnostics/output-volume'

vi.mock('../../../../power/output-volume', () => ({
  outputVolume: async () => ({ level: 36, muted: false })
}))

it('allows only a directly paired owner phone to read or change system sound', async () => {
  const method = DIAGNOSTICS_METHODS.find((item) => item.name === 'diagnostics.outputVolume')!
  const phone: Partial<RpcContext> = {
    callerScope: { kind: 'mobile' },
    pairedDeviceId: 'a',
    clientKind: 'mobile',
    caller: { kind: 'paired-device', deviceId: 'a' }
  }
  const visitor = { kind: 'bot-share', botId: 'b', accountId: 'visitor' } as const
  expect(
    denyRpcMethodForCaller(visitor, method.name, method.permission, method.share)
  ).not.toBeNull()
  expect(
    denyRpcMethodForCaller(
      { ...visitor, workspaceTier: true },
      method.name,
      method.permission,
      method.share
    )
  ).not.toBeNull()
  expect(
    denyRpcMethodForCaller({ kind: 'mobile' }, method.name, method.permission, method.share)
  ).toBeNull()
  const denied: Partial<RpcContext>[] = [
    { callerScope: visitor },
    { callerScope: { kind: 'owner' } },
    { callerScope: { kind: 'mobile', delegated: true } },
    { pairedDeviceParentId: 'p' },
    { clientKind: 'runtime' },
    { caller: { kind: 'paired-device', agent: true, deviceId: 'a' } },
    { pairedDeviceId: 'other' },
    { caller: undefined }
  ]
  for (const params of [{}, { level: 30 }, { muted: true }]) {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: this handler needs only the transport identity.
    expect(await method.handler(params, phone as RpcContext)).toEqual({ level: 36, muted: false })
    for (const patch of denied) {
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: access must fail before device I/O.
      await expect(method.handler(params, { ...phone, ...patch } as RpcContext)).rejects.toThrow(
        'forbidden'
      )
    }
  }
  for (const level of [-1, 101, 0.5, '1']) {
    expect(OutputVolumeParams.safeParse({ level }).success).toBe(false)
  }
})
