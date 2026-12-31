import {
  ModelFavoritesRead,
  ModelFavoritesWrite
} from '../../../../../shared/rpc-contract/client-ui/model-favorites-params'
import { modelFavorites } from './model-favorites'
import { defineMethod, InvalidArgumentError } from '../../core'
export const MODEL_FAVORITE_METHODS = [
  defineMethod({
    name: 'ui.getModelFavorites',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'execution-host', teammate: 'refused' },
    params: ModelFavoritesRead,
    handler: ({ agent }, { runtime }) =>
      modelFavorites(runtime.parts.commands.getUIState().modelFavoritesV1, agent)?.reply
  }),
  defineMethod({
    name: 'ui.mutateModelFavorites',
    permission: 'settings-write',
    share: 'not-shared',
    callers: { phone: 'execution-host', teammate: 'refused' },
    params: ModelFavoritesWrite,
    handler: (params, { runtime }) => {
      const all = runtime.parts.commands.getUIState().modelFavoritesV1
      const result = modelFavorites(all, params.agent, params)
      if (!result) {
        throw new InvalidArgumentError('Too many pinned models')
      }
      runtime.parts.commands.updateUIState({ modelFavoritesV1: result.store })
      return result.reply
    }
  })
]
