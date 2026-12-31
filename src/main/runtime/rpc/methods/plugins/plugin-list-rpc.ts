import type { RpcResultByMethod } from '#shared/rpc-contract/rpc-result-by-method'
import { defineMethod, notShared } from '../../core'
import { listIdlePluginsForRpc } from './plugin-rpc-slots'
import { remotePluginEntry } from '../../../../../shared/apimes/desktop-plugin-source'

/** Lightweight `plugins.list` group registered ahead of `plugins.*` so disabled/idle listings avoid loading plugin RPC modules. */
export const PLUGIN_LIST_METHODS = [
  defineMethod({
    name: 'plugins.list',
    ...notShared('workspace'),
    callers: { phone: 'refused', teammate: 'refused' },
    params: null,
    handler: async (_, context): Promise<RpcResultByMethod['plugins.list']> => {
      const idle = await listIdlePluginsForRpc()
      const entries = idle ?? (await (await import('./plugins')).listPluginsForRpc())
      return context.pairedDeviceId || context.caller?.kind === 'paired-device'
        ? entries.map(remotePluginEntry)
        : entries
    }
  })
]
