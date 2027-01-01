import { OutputVolumeParams } from '../../../../../shared/diagnostics/output-volume'
import { outputVolume } from '../../../../power/output-volume'
import { isHostOwnPhone } from '../../callers/host-own-phone'
import { DiagnosticsMemoryParams } from '../../../../../shared/rpc-contract/host-management/diagnostics-memory-params'
import { defineMethod } from '../../core'
import { readHostLoad } from '../../../../memory/host-load'
import { toPairedMemoryReply } from '../../../../memory/memory-snapshot-paired-reply'
import type { RpcResultByMethod } from '#shared/rpc-contract/rpc-result-by-method'

export const DIAGNOSTICS_METHODS = [
  defineMethod({
    name: 'diagnostics.outputVolume',
    permission: 'desktop-control',
    share: 'not-shared',
    callers: { phone: 'paired-desktop', teammate: 'refused' },
    params: OutputVolumeParams,
    handler: async (params, context): Promise<RpcResultByMethod['diagnostics.outputVolume']> => {
      const { caller, callerScope, pairedDeviceId } = context
      if (
        !isHostOwnPhone(context) ||
        callerScope?.kind !== 'mobile' ||
        callerScope.delegated ||
        !pairedDeviceId ||
        caller?.kind !== 'paired-device' ||
        caller.agent ||
        caller.deviceId !== pairedDeviceId ||
        context.plugin
      ) {
        throw new Error('forbidden')
      }
      return outputVolume(params)
    }
  }),
  defineMethod({
    name: 'diagnostics.hostLoad',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'paired-desktop', teammate: 'refused' },
    params: null,
    handler: (): Promise<RpcResultByMethod['diagnostics.hostLoad']> => readHostLoad()
  }),
  defineMethod({
    name: 'diagnostics.memory',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'paired-desktop', teammate: 'refused' },
    params: DiagnosticsMemoryParams,
    handler: async (
      params,
      { runtime, caller }
    ): Promise<RpcResultByMethod['diagnostics.memory']> => {
      const snapshot = await runtime.parts.host.getMemorySnapshot()
      if (caller?.kind === 'local-cli' || caller?.kind === 'desktop') {
        return snapshot
      }
      // Paired machines get terminals only unless they opt in with includeAgents: true.
      return toPairedMemoryReply(snapshot, { includeAgents: params.includeAgents === true })
    }
  })
]
