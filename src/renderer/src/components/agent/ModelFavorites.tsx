import { useWindowStreamVisible } from '@/lib/window-activity/use-window-stream-visibility'
import {
  createContext,
  useCallback,
  useEffect,
  useMemo,
  useSyncExternalStore,
  type ReactNode
} from 'react'
import { Pin, X } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { useIsSharedBotHost } from '@/runtime/hosts/shared-bot-hosts/shared-bot-host-catalog'
import { toRuntimeExecutionHostId } from '#shared/execution-host/execution-host'
import { createModelFavoritesHook } from '../../../../shared/apimes/apimes/use-model-favorites'
import { ModelFavoritesReply } from '../../../../shared/rpc-contract/client-ui/model-favorites-params'
import type {
  FavoriteClient,
  FavoriteEdit
} from '../../../../shared/apimes/apimes/apimes-model-favorites'
import { tuiAgentDisplayName } from '../../../../shared/agent-launch/catalog/tui-agent-display-names'
import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'

const useModelFavorites = createModelFavoritesHook({ useEffect, useMemo, useSyncExternalStore })

export const ChatFavorites = createContext<FavoriteClient | undefined>(undefined)

export function useDesktopFavorites(
  agent: string | undefined,
  host?: RuntimeClientTarget,
  open = true
) {
  const environmentId = host?.kind === 'environment' ? host.environmentId : undefined
  // A shared agent's chat uses this person's own list, never its owner's, whose computer refuses it.
  const elsewhere = useIsSharedBotHost(
    environmentId ? toRuntimeExecutionHostId(environmentId) : undefined
  )
  const request = useCallback(
    async (agent: string, edit?: FavoriteEdit) => {
      const target: RuntimeClientTarget =
        environmentId && !elsewhere ? { kind: 'environment', environmentId } : { kind: 'local' }
      const result = await callRuntimeRpc(
        target,
        edit ? 'ui.mutateModelFavorites' : 'ui.getModelFavorites',
        { agent, ...edit },
        { timeoutMs: 5000 }
      )
      const reply = ModelFavoritesReply.parse(result)
      return elsewhere ? { ...reply, elsewhere } : reply
    },
    [environmentId, elsewhere]
  )
  return useModelFavorites(agent, request, open, useWindowStreamVisible())
}

export function modelSource(agent: string, key: string) {
  return key.startsWith('apimes:') ? 'APIMes' : (tuiAgentDisplayName(agent) ?? agent)
}

export function FavoriteRow({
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
  const t = useTranslate()
  if (!client) {
    return children
  }
  const pinned = client.pinned(modelKey)
  const pin = pinned
    ? t('apimes.modelPicker.unpin', 'Unpin')
    : t('apimes.modelPicker.pin', 'Pin to Frequent')
  const remove = t('apimes.modelPicker.remove', 'Remove from Frequent')
  const style =
    'flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring'
  return (
    <div className="flex items-center gap-1 [&>[cmdk-item]]:min-w-0 [&>[cmdk-item]]:flex-1">
      {children}
      <button
        type="button"
        title={pin}
        aria-label={pin}
        aria-pressed={pinned}
        className={style}
        onKeyDown={(e) => e.stopPropagation()}
        onClick={() => client.edit(pinned ? 'unpin' : 'pin', modelKey)}
      >
        <Pin className={pinned ? 'size-3.5 fill-current' : 'size-3.5'} />
      </button>
      {frequent ? (
        <button
          type="button"
          title={remove}
          aria-label={remove}
          className={style}
          onKeyDown={(e) => e.stopPropagation()}
          onClick={() => client.edit('remove', modelKey)}
        >
          <X className="size-3.5" />
        </button>
      ) : null}
    </div>
  )
}

export function MissingFavorites({
  client,
  agent,
  keys
}: {
  client?: FavoriteClient
  agent: string
  keys: string[]
}) {
  const t = useTranslate()
  if (!client) {
    return null
  }
  return (
    <>
      {client.failed ? (
        <div role="alert" className="p-2 text-xs text-destructive">
          {t('apimes.modelPicker.failed', 'Could not save changes. Try again.')}
        </div>
      ) : null}
      {keys.map((key) => (
        <FavoriteRow key={key} modelKey={key} client={client} frequent>
          <span aria-disabled="true" className="flex-1 truncate px-2 text-xs text-muted-foreground">
            {modelSource(agent, key)} · {key.slice(key.indexOf(':') + 1)} ·{' '}
            {t('apimes.modelPicker.unavailable', 'Temporarily unavailable')}
          </span>
        </FavoriteRow>
      ))}
    </>
  )
}
