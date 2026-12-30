import { useAppActive } from '../hooks/use-now'
import { isTuiAgent } from '../../../src/shared/agent-launch/catalog/tui-agent-config'
import {
  createContext,
  useContext,
  useState,
  useRef,
  useCallback,
  useEffect,
  useMemo,
  useSyncExternalStore,
  type ReactNode
} from 'react'
import { View, Pressable, StyleSheet, type HostInstance } from 'react-native'
import { Pin, PinOff, MoreHorizontal, CircleMinus } from './icons/app-icons'
import { PullDownMenu } from './nav-bar/PullDownMenu'
import { ListRow } from './list/ListGroup'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { useMobileColors } from '../theme/use-mobile-color-scheme'
import { bindDeferredRpcOperation, defineRpcOperation } from '../transport/rpc/rpc-operation'
import { rpcResultVariant } from '../transport/rpc/rpc-operation-result-reader'
import type { RpcClient } from '../transport/rpc/rpc-client-contract'
import { ModelFavoritesReply } from '../../../src/shared/rpc-contract/client-ui/model-favorites-params'
import { createModelFavoritesHook } from '../../../src/shared/apimes/apimes/use-model-favorites'
import type {
  FavoriteClient,
  FavoriteEdit
} from '../../../src/shared/apimes/apimes/apimes-model-favorites'
import { tuiAgentDisplayName } from '../../../src/shared/agent-launch/catalog/tui-agent-display-names'

const useModelFavorites = createModelFavoritesHook({ useEffect, useMemo, useSyncExternalStore })

const read = bindDeferredRpcOperation(
  defineRpcOperation({
    name: 'ui.read-model-favorites',
    method: 'ui.getModelFavorites',
    acceptance: 'require-result-or-throw',
    barrier: 'after-caller-barrier',
    read: rpcResultVariant('favorites', ModelFavoritesReply)
  })
)
const write = bindDeferredRpcOperation(
  defineRpcOperation({
    name: 'ui.write-model-favorites',
    method: 'ui.mutateModelFavorites',
    acceptance: 'require-result-or-throw',
    barrier: 'after-caller-barrier',
    read: rpcResultVariant('favorites', ModelFavoritesReply)
  })
)

/** A shared agent's chat runs on its owner's computer, which refuses this list: the viewer's own is on
 *  their paired computer, given here (null while there is none). Absent: the chat's own host. */
export const ViewerFavoritesClient = createContext<RpcClient | null | undefined>(undefined)

export function useMobileFavorites(
  chatClient: RpcClient | null | undefined,
  agent: string | undefined,
  open: boolean
) {
  const viewer = useContext(ViewerFavoritesClient)
  const elsewhere = viewer !== undefined
  const client = elsewhere ? viewer : chatClient
  const request = useCallback(
    async (agent: string, edit?: FavoriteEdit) => {
      if (!client || !isTuiAgent(agent)) {
        throw new Error('Disconnected')
      }
      const reply = edit
        ? write.interpret(await write.request(client, { agent, ...edit }))
        : read.interpret(await read.request(client, { agent }))
      return elsewhere ? { ...reply, elsewhere } : reply
    },
    [client, elsewhere]
  )
  return useModelFavorites(agent, request, open && !!client, useAppActive())
}

export function modelSource(agent: string, key: string) {
  return key.startsWith('apimes:') ? 'APIMes' : (tuiAgentDisplayName(agent) ?? agent)
}

export function MobileFavoriteRow({
  client,
  modelKey,
  frequent,
  children
}: {
  client?: FavoriteClient
  modelKey: string
  frequent?: boolean
  children: ReactNode
}) {
  const t = useMobileTranslation()
  const [open, setOpen] = useState(false)
  const anchor = useRef<HostInstance>(null)
  const colors = useMobileColors()
  if (!client) {
    return children
  }
  const pinned = client.pinned(modelKey)
  const Icon = pinned ? PinOff : Pin
  const pinLabel = pinned
    ? t('apimes.modelPicker.unpin', 'Unpin')
    : t('apimes.modelPicker.pin', 'Pin to Frequent')
  const toggle = () => client.edit(pinned ? 'unpin' : 'pin', modelKey)
  const remove = t('apimes.modelPicker.remove', 'Remove from Frequent')
  return (
    <View style={styles.row}>
      <View style={styles.content}>{children}</View>
      <Pressable
        style={styles.button}
        accessibilityRole="button"
        accessibilityLabel={pinLabel}
        accessibilityState={{ selected: pinned }}
        onPress={toggle}
      >
        <Icon size={18} color={colors.textSecondary} />
      </Pressable>
      {frequent ? (
        <>
          <Pressable
            style={styles.button}
            accessibilityRole="button"
            accessibilityLabel={remove}
            ref={anchor}
            onPress={() => setOpen(true)}
          >
            <MoreHorizontal size={18} color={colors.textSecondary} />
          </Pressable>
          {open ? (
            <PullDownMenu
              visible
              anchorRef={anchor}
              onClose={() => setOpen(false)}
              groups={[
                [
                  { id: 'pin', label: pinLabel, icon: Icon, onPress: toggle },
                  {
                    id: 'remove',
                    label: remove,
                    icon: CircleMinus,
                    onPress: () => client.edit('remove', modelKey)
                  }
                ]
              ]}
            />
          ) : null}
        </>
      ) : null}
    </View>
  )
}
export function MissingFavorites({
  client,
  keys,
  agent
}: {
  client?: FavoriteClient
  keys: string[]
  agent: string
}) {
  const t = useMobileTranslation()
  return (
    <>
      {client?.failed ? (
        <ListRow title={t('apimes.modelPicker.failed', 'Could not save changes. Try again.')} />
      ) : null}
      {keys.map((key) => (
        <MobileFavoriteRow key={key} modelKey={key} client={client} frequent>
          <ListRow
            title={key.slice(key.indexOf(':') + 1)}
            disabled
            subtitle={[
              modelSource(agent, key),
              t('apimes.modelPicker.unavailable', 'Temporarily unavailable')
            ].join(' · ')}
          />
        </MobileFavoriteRow>
      ))}
    </>
  )
}
const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
  content: { flex: 1, minWidth: 0 },
  button: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }
})
