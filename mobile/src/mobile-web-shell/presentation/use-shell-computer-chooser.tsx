import { useRouter } from 'expo-router'
import { useCallback, useRef, useState, type ReactNode } from 'react'
import { routeStatusLabel } from '../../components/host-connection/RouteBadge'
import { StatusDot } from '../../components/feedback/StatusDot'
import { PickerModal, type PickerOption } from '../../components/sheets/PickerModal'
import {
  selectConnectableHostProfiles,
  sortHostsForDisplay
} from '../../host-catalog/host-catalog-selection'
import { loadHostCatalog } from '../../host-catalog/host-store'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { useRpcClientContext } from '../../transport/connection/client-context'
import { currentPath } from '../../transport/connection/connection-route-status'

// A computer's own pages that every computer has; anything deeper belongs to one workspace.
const HOST_LEVEL_PAGES = new Set(['tasks', 'automations', 'accounts', 'mcp'])

/** Where switching to `nextHostId` lands: the same computer-level page, else its workspace list. */
export function switchedComputerHref(pathname: string, nextHostId: string): string {
  const [, prefix, , page, ...rest] = pathname.split('/')
  const base = `/h/${encodeURIComponent(nextHostId)}`
  return prefix === 'h' && page && rest.length === 0 && HOST_LEVEL_PAGES.has(page)
    ? `${base}/${page}`
    : base
}

/** Serves the page's native.computers.choose: a sheet of paired computers, then opens the one picked. */
export function useShellComputerChooser(
  hostId: string,
  pathname: string
): { choose: () => Promise<{ switched: boolean }>; sheet: ReactNode } {
  const t = useMobileTranslation()
  const router = useRouter()
  const ctx = useRpcClientContext()
  const [options, setOptions] = useState<PickerOption[] | null>(null)
  const settle = useRef<((switched: boolean) => void) | null>(null)
  const picked = useRef<string | null>(null)

  const choose = useCallback(async (): Promise<{ switched: boolean }> => {
    const profiles = selectConnectableHostProfiles(await loadHostCatalog())
    const states = Object.fromEntries(
      profiles.map(({ id }) => [id, ctx.getKnownState(id) ?? 'disconnected'])
    )
    const hosts = sortHostsForDisplay(profiles, states)
    // A second ask while the sheet is open answers the first as not switched.
    settle.current?.(false)
    picked.current = null
    setOptions(
      hosts.map((host): PickerOption => {
        const state = states[host.id]
        return {
          value: host.id,
          label: host.name,
          subtitle: routeStatusLabel(currentPath(state, ctx.getActivePath(host.id)), t),
          renderIcon: () => <StatusDot state={state} />
        }
      })
    )
    return new Promise((resolve) => {
      settle.current = (switched) => resolve({ switched })
    })
  }, [ctx, t])

  const finish = () => {
    const next = picked.current
    const switched = next !== null && next !== hostId
    settle.current?.(switched)
    settle.current = null
    picked.current = null
    if (switched) {
      router.replace(switchedComputerHref(pathname, next))
    }
  }

  return {
    choose,
    sheet: (
      <PickerModal
        visible={options !== null}
        title={t('hostScreen.switchComputer', 'Switch computer')}
        options={options ?? []}
        selected={hostId}
        onSelect={(value) => {
          picked.current = value
          setOptions(null)
        }}
        onClose={() => setOptions(null)}
        onAfterClose={finish}
      />
    )
  }
}
