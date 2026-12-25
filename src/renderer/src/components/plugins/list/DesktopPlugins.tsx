// @protected-copy scope=file
import { desktopPluginEntry } from './desktop-plugin-entry'
import { usePluginDescriptions } from '../presentation/apimes-plugin-descriptions'
import { useComputerFilter } from '@/components/sidebar/chrome/ComputerFilterPill'
import { useState, useEffect } from 'react'
import { pluginBlockCopy } from '../presentation/plugin-block-copy'
import { Loader2 } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { desktopRequest } from '../../settings/runtime-environments/desktop-access'
import { Button } from '../../ui/button'
import { PluginCompactCard } from './PluginCompactCard'
import { PluginListGroup } from './PluginListGroup'
import { pluginListEntryFromListing } from './plugin-list-entries'
import { installButtonLabel } from '../catalog/PluginCardAction'
import { sourceInstallTrustPrompt } from '../presentation/plugin-install-trust'
import { usePluginInstallTrust } from '../state/use-plugin-install-trust'
import type { usePluginInstallAction } from '../state/use-plugin-install-action'
import {
  catalogDecision,
  installPinned,
  missingPlugins,
  localInstall,
  readComputerPlugins,
  requireSafeList,
  type DesktopPlugin,
  type ComputerPlugins
} from './desktop-plugins'
import type {
  PluginMarketplaceHostListing,
  PluginMarketplaceHostSourceState
} from '../../../../../preload/api/plugins/plugin-host-api'
import { sanitizePluginDisplayText } from '../../../../../shared/plugins/manifest/plugin-display-text'

export function useComputerPlugins() {
  const [computers, setComputers] = useState<ComputerPlugins[]>([])
  const account = useAppStoreKey('orcaProfileAuthStatus', (s) => s?.cloud?.email)
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    setComputers([])
    if (isWebClientLocation()) {
      return
    }
    void desktopRequest({ action: 'list' }).then(async (view) => {
      if (signal.aborted) {
        return
      }
      const devices = view.devices?.filter((d) => d.environmentId) ?? []
      if (!devices.some((d) => d.route)) {
        return
      }
      const rows = await Promise.all(
        devices.map((d) =>
          readComputerPlugins({ ...d, id: d.environmentId! }, () =>
            callRuntimeRpc(
              { kind: 'environment', environmentId: d.environmentId! },
              'plugins.list',
              undefined,
              {
                timeoutMs: 8000,
                signal,
                background: true,
                paramsForStatus: (status) => requireSafeList(status?.capabilities)
              }
            )
          )
        )
      )
      if (!signal.aborted) {
        setComputers(rows)
      }
    })
    return () => controller.abort()
  }, [account])
  return computers
}

type Props = {
  computers: ComputerPlugins[]
  installed: readonly { pluginKey: string }[]
  listings: readonly PluginMarketplaceHostListing[]
  retry: (sourceId: string) => Promise<void>
  sources: readonly PluginMarketplaceHostSourceState[]
  install: Pick<ReturnType<typeof usePluginInstallAction>, 'phaseOf' | 'install'>
  onInstalled: (key: string) => Promise<void>
}
export function DesktopPlugins({
  computers,
  installed,
  listings,
  sources,
  retry,
  install,
  onInstalled
}: Props) {
  const t = useTranslate()
  const descriptions = usePluginDescriptions()
  const confirm = usePluginInstallTrust()
  const [busy, setBusy] = useState<string>()
  const [failure, setFailure] = useState<{ id: string; reason: string }>()
  const [alternative, setAlternative] = useState<{ id: string; hash: string; version: string }>()
  const selected = useComputerFilter()
  const groups = computers
    .filter((c) => !selected || selected.environmentIds.includes(c.id))
    .map((c) => ({ ...c, plugins: missingPlugins(c.plugins, installed) }))
  if (selected?.id === 'local' || (!selected && !groups.some((c) => c.plugins.length || c.issue))) {
    return null
  }
  const unavailable = t(
    'desktopPlugins.unavailable',
    'This source is unavailable on this computer.'
  )
  function row(p: DesktopPlugin, computer: string) {
    const id = `${computer}/${p.pluginKey}`
    const result = localInstall(p, listings, sources)
    const source = result?.kind === 'git' || result?.kind === 'marketplace' ? result : undefined
    const entry = desktopPluginEntry(
      p,
      descriptions,
      source?.kind === 'marketplace' ? pluginListEntryFromListing(source.listing) : undefined
    )
    const phase = install.phaseOf(p.pluginKey)
    const pending = busy === id || phase?.kind === 'installing'
    const problem = failure?.id === id ? failure.reason : undefined
    const other = alternative?.id === id ? alternative : undefined
    const reason =
      p.isDev || p.unavailableSource === 'local'
        ? t(
            'desktopPlugins.local',
            'Local folders and development plugins can’t be installed here.'
          )
        : problem === 'unavailable'
          ? unavailable
          : blockedReason()
    function blockedReason() {
      switch (result?.kind) {
        case 'blocked':
          return pluginBlockCopy(result.block, t)
        case 'refreshing':
          return t('desktopPlugins.refreshing', 'Updating plugin catalog…')
        case 'stale':
          return t(
            'desktopPlugins.stale',
            'The plugin catalog is out of date. Installation is unavailable.'
          )
        case 'missingCatalog':
          return t(
            'desktopPlugins.missingCatalog',
            'This catalog hasn’t been added on this computer.'
          )
        case 'missingPlugin':
          return t(
            'desktopPlugins.missingPlugin',
            'This plugin isn’t listed in the latest catalog.'
          )
        case 'git':
        case 'marketplace':
          return undefined
        case undefined:
          return t('desktopPlugins.invalid', 'This plugin’s source couldn’t be verified.')
      }
    }
    const error =
      problem === 'mismatch'
        ? t(
            'desktopPlugins.mismatch',
            'The source doesn’t match the other computer’s copy. Nothing was installed.'
          )
        : problem === 'failed'
          ? t('desktopPlugins.failed', 'Installation failed. Check the connection and try again.')
          : phase?.kind === 'error'
            ? phase.message
            : undefined
    async function run() {
      if (!source || busy) {
        return
      }
      setBusy(id)
      setFailure(undefined)
      try {
        if (source.kind === 'marketplace') {
          await install.install(source.listing, undefined, (preview) => {
            const decision = catalogDecision(
              p,
              preview.contentHash,
              preview.manifest.version,
              other
            )
            if (decision === 'install') {
              return true
            }
            if (decision === 'mismatch') {
              setFailure({ id, reason: 'mismatch' })
            } else {
              setAlternative({ id, hash: preview.contentHash, version: preview.manifest.version })
            }
            return false
          })
        } else {
          const result = await installPinned(
            source,
            () => confirm(sourceInstallTrustPrompt(source)),
            (s) => window.api.plugins.install(s)
          )
          if (result) {
            await onInstalled(result.pluginKey)
          }
        }
      } catch (e) {
        setFailure({
          id,
          reason:
            e instanceof Error && ['unavailable', 'mismatch'].includes(e.message)
              ? e.message
              : 'failed'
        })
      }
      setBusy(undefined)
    }
    return (
      <PluginCompactCard
        key={p.pluginKey}
        entry={entry}
        palettes={[]}
        metaDetail={p.version}
        notice={
          error
            ? { tone: 'destructive', text: error }
            : reason
              ? { tone: 'warning', text: reason }
              : other
                ? {
                    tone: 'warning',
                    text: t(
                      'desktopPlugins.changed',
                      'Only version {{version}} is available from the catalog.',
                      { version: other.version }
                    )
                  }
                : undefined
        }
        action={
          result?.kind === 'stale' ? (
            <Button variant="ghost" size="xs" onClick={() => void retry(result.sourceId)}>
              {t('auto.components.settings.PluginManager.retry', 'Retry')}
            </Button>
          ) : reason ? null : (
            <Button
              variant="outline"
              size="xs"
              disabled={!!busy || pending}
              onClick={() => void run()}
            >
              {pending ? (
                <>
                  <Loader2 className="animate-spin" />
                  {installButtonLabel({ kind: 'installing' }, t)}
                </>
              ) : other ? (
                t('desktopPlugins.installVersion', 'Install {{version}} locally', {
                  version: other.version
                })
              ) : (
                t('desktopPlugins.install', 'Install locally')
              )}
            </Button>
          )
        }
      />
    )
  }
  return (
    <div className="@container/plugin-catalog space-y-4">
      {selected && installed.length > 0 && groups.some((group) => group.plugins.length > 0) ? (
        <p className="text-sm leading-5 wrap-anywhere text-muted-foreground">
          {t(
            'desktopPlugins.order',
            'Plugins on {{host}} appear first, followed by plugins on this computer.',
            { host: selected.name }
          )}
        </p>
      ) : null}
      <PluginListGroup
        layout="compact"
        title={
          selected
            ? t('desktopPlugins.hostTitle', 'Plugins on {{host}}', { host: selected.name })
            : t('desktopPlugins.title', 'Plugins on other computers')
        }
        notice={
          <p className="text-xs text-muted-foreground">
            {!groups.some((c) => c.plugins.length || c.issue)
              ? t(
                  'auto.components.settings.PluginListEmptyStates.noFilterMatches',
                  'No plugins match these filters'
                )
              : t(
                  'desktopPlugins.note',
                  'Install from the original source. Plugin data, settings and sign-ins stay on the other computer.'
                )}
          </p>
        }
      />
      {groups.map((c) =>
        c.issue || c.plugins.length ? (
          <PluginListGroup
            key={c.id}
            showHeading={!selected}
            title={sanitizePluginDisplayText(c.name)}
            layout="compact"
            notice={
              c.issue ? (
                <p className="text-xs text-muted-foreground">
                  {c.issue === 'update'
                    ? t('desktopPlugins.update', 'Update the other computer to view its plugins.')
                    : c.issue === 'offline'
                      ? t('desktopPlugins.offline', 'This computer is offline.')
                      : t('desktopPlugins.readFailed', 'Couldn’t read plugins from this computer.')}
                </p>
              ) : null
            }
          >
            {c.plugins.map((p) => row(p, c.id))}
          </PluginListGroup>
        ) : null
      )}
    </div>
  )
}
