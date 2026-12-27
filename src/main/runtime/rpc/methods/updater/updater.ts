import { updatePreferencePatch } from './update-preference-patch'
import { defineMethod } from '../../core'
import {
  runRemoteUpdateCard,
  checkRemoteServerUpdater,
  downloadRemoteServerUpdater,
  getRemoteServerUpdaterSnapshot,
  installRemoteServerUpdater
} from '../../../hosts/management/remote-server-updater'
import {
  UpdaterPreferencesParams,
  UpdaterCheckParams,
  UpdaterInstallParams
} from '../../../../../shared/rpc-contract/updater/updater-params'
import { readUpdateRestartImpact } from '../../../hosts/management/update-restart-impact'

export const UPDATER_METHODS = [
  defineMethod({
    name: 'updater.getStatus',
    permission: 'workspace',
    share: 'not-shared',
    // Phones gate their Orca update sheet on updater.mobile.v1.
    callers: { phone: 'execution-host', teammate: 'refused' },
    params: null,
    handler: (_params, { runtime }) => getRemoteServerUpdaterSnapshot(runtime.getRuntimeId())
  }),
  defineMethod({
    name: 'updater.check',
    permission: 'host-admin',
    share: 'not-shared',
    callers: { phone: 'execution-host', teammate: 'refused' },
    params: UpdaterCheckParams,
    handler: (params, { runtime }) =>
      params.card
        ? runRemoteUpdateCard(runtime.getRuntimeId(), params.card)
        : checkRemoteServerUpdater(runtime.getRuntimeId(), params)
  }),
  defineMethod({
    name: 'updater.setPreference',
    permission: 'host-admin',
    share: 'not-shared',
    callers: { phone: 'execution-host', teammate: 'refused' },
    params: UpdaterPreferencesParams,
    handler: async (params, { runtime }) => {
      const id = runtime.getRuntimeId()
      const { card } = await getRemoteServerUpdaterSnapshot(id)
      const store = runtime.requireStore()
      if (!store.updateSettingsAndFlush) {
        throw new Error('update_settings_unavailable')
      }
      await store.updateSettingsAndFlush(updatePreferencePatch(card?.preferences, params), {
        notifyListeners: true
      })
      return getRemoteServerUpdaterSnapshot(id)
    }
  }),
  defineMethod({
    name: 'updater.download',
    permission: 'host-admin',
    share: 'not-shared',
    callers: { phone: 'execution-host', teammate: 'refused' },
    params: null,
    handler: (_params, { runtime }) => downloadRemoteServerUpdater(runtime.getRuntimeId())
  }),
  defineMethod({
    name: 'updater.install',
    permission: 'host-admin',
    share: 'not-shared',
    callers: { phone: 'execution-host', teammate: 'refused' },
    params: UpdaterInstallParams,
    handler: (params, { runtime }) => installRemoteServerUpdater(runtime.getRuntimeId(), params)
  }),
  // A remote client's restart confirm names exactly what the update would stop.
  defineMethod({
    name: 'updater.restartImpact',
    permission: 'workspace',
    share: 'not-shared',
    // A phone's restart waits for its confirm, which names what this says will stop.
    callers: { phone: 'execution-host', teammate: 'refused' },
    params: null,
    handler: () => readUpdateRestartImpact()
  })
]
