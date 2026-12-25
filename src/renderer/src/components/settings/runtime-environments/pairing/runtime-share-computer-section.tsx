import { useRuntimeServersPage } from '../runtime-servers-page-context'
import { useCallback, useEffect, useRef, useState } from 'react'
import { ControllingComputers } from '../controlling-computers'
import { useStudioPlan } from '@/lib/use-studio-plan'
import { useStudioPlanRecheck } from '../../../mobile/use-studio-plan-recheck'
import { StudioPlanNotice } from '../../../mobile/pairing/MobileRelayBetaNotice'
import { DesktopPanel } from '../desktop-panel'
import { Laptop, Star } from 'lucide-react'
import { computerVersion, newerTarget } from '../computer-display'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { useMountedRef } from '@/hooks/useMountedRef'
import { useTranslate } from '@/i18n/use-translate'
import type { RuntimeAccessGrant } from '../../../../../../shared/remote-runtime/host-catalog/runtime-access-grants'
import { Button } from '../../../ui/button'
import { ServerRowTag } from '../../host-rows/ServerListRow'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger
} from '../../../ui/dialog'
import { MachineNameField } from '../../../machine-identity/MachineNameField'
import { RuntimePairingUrlGenerator } from './RuntimePairingUrlGenerator'
import { useThisComputerName } from '../../../machine-identity/use-published-machine-name'
import { runtimePairingLinkCache } from './runtime-pairing-link-state'

/** Desktop only: this computer's row, named as others see it, with Share or Manage on the right. */
export function RuntimeShareComputerSection({
  onMakeDefault,
  isDefault = false
}: {
  /** Tag only when remote servers are listed; alone, this computer is the default by elimination. */
  onMakeDefault?: (trigger: HTMLButtonElement) => void
  isDefault?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const { desktop } = useRuntimeServersPage()
  const plan = useStudioPlan(true)
  useStudioPlanRecheck(!!plan?.warn, () => {})
  const [open, setOpen] = useState(false)
  const [editingName, setEditingName] = useState(false)
  const [runtimeAccessGrants, setRuntimeAccessGrants] = useState<RuntimeAccessGrant[] | null>()
  const mountedRef = useMountedRef()
  const accessGrantRequest = useRef(0)
  const publishedMachineName = useThisComputerName()
  const [version, setVersion] = useState<string>()
  useEffect(() => {
    void window.api.updater
      .getVersion()
      .then(setVersion)
      .catch(() => {})
  }, [])
  const update = useAppStoreKey('updateStatus')
  const target = newerTarget(
    version,
    update.state === 'available' && !update.externallyManaged ? update.version : null
  )

  const loadRuntimeAccessGrants = useCallback(async () => {
    const request = ++accessGrantRequest.current
    const { runtimePairingDeviceId } = runtimePairingLinkCache
    const result = await window.api.mobile.listRuntimeAccessGrants().catch(() => null)
    if (mountedRef.current && request === accessGrantRequest.current) {
      if (
        result &&
        runtimePairingDeviceId !== null &&
        runtimePairingDeviceId === runtimePairingLinkCache.runtimePairingDeviceId
      ) {
        const generatedGrant = result.grants.find(
          (grant) => grant.deviceId === runtimePairingDeviceId
        )
        runtimePairingLinkCache.grantStatus = !generatedGrant
          ? 'removed'
          : generatedGrant.lastSeenAt === null
            ? 'unused'
            : 'used'
      }
      setRuntimeAccessGrants(result?.grants ?? null)
    }
  }, [mountedRef])
  useEffect(() => {
    const refresh = (): void => void loadRuntimeAccessGrants()
    const unsubscribe = window.api.mobile.onDevicesChanged(refresh)
    window.addEventListener('focus', refresh)
    refresh()
    return () => {
      accessGrantRequest.current += 1
      unsubscribe()
      window.removeEventListener('focus', refresh)
    }
  }, [loadRuntimeAccessGrants])

  const handleOpenChange = (next: boolean): void => {
    setOpen(next)
    if (!next) {
      setEditingName(false)
    }
    void loadRuntimeAccessGrants()
  }

  const handleAccessGrantRevoked = (deviceId: string): void => {
    if (!mountedRef.current) {
      return
    }
    setRuntimeAccessGrants(
      (current) => current?.filter((grant) => grant.deviceId !== deviceId) ?? current
    )
    void loadRuntimeAccessGrants()
  }

  const activeLinkCount = runtimeAccessGrants?.length ?? null
  const activeLinksLabel = !activeLinkCount
    ? null
    : activeLinkCount === 1
      ? t('auto.components.settings.serverList.oneActiveLink', '1 active link')
      : t('auto.components.settings.serverList.activeLinks', '{{value0}} active links', {
          value0: activeLinkCount
        })

  const legacy = (
    <>
      {' '}
      {activeLinksLabel ? (
        <p className="text-xs text-muted-foreground">{activeLinksLabel}</p>
      ) : null}
      <RuntimePairingUrlGenerator
        framed={false}
        showHeader={false}
        runtimeAccessGrants={runtimeAccessGrants ?? null}
        loadRuntimeAccessGrants={loadRuntimeAccessGrants}
        onAccessGrantRevoked={handleAccessGrantRevoked}
      />
      {runtimeAccessGrants === null ? (
        <div className="flex items-center justify-between gap-2">
          <p role="status" className="text-xs text-muted-foreground">
            {t(
              'auto.components.settings.RuntimePairingUrlGenerator.1b4e0bbcc5',
              'Failed to load shared access grants.'
            )}
          </p>
          <Button
            type="button"
            variant="outline"
            size="xs"
            onClick={() => {
              setRuntimeAccessGrants(undefined)
              void loadRuntimeAccessGrants()
            }}
          >
            {t('auto.components.settings.serverList.retry', 'Retry')}
          </Button>
        </div>
      ) : null}
      {editingName ? (
        <MachineNameField id="runtime-share-machine-name" />
      ) : (
        <div className="flex items-center gap-2 border-t border-border pt-3 text-xs text-muted-foreground">
          <span className="min-w-0 truncate">
            {t('auto.components.settings.serverList.shownAs', 'Shown to others as {{name}}', {
              name:
                publishedMachineName ??
                t('auto.components.settings.serverList.thisComputer', 'This computer')
            })}
          </span>
          <span aria-hidden>·</span>
          <button
            type="button"
            className="shrink-0 cursor-pointer rounded-sm text-foreground underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            onClick={() => setEditingName(true)}
          >
            {t('auto.components.settings.serverList.editName', 'Edit')}
          </button>
        </div>
      )}
    </>
  )
  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <div data-settings-section="share-computer" className="scroll-mt-8 space-y-2">
        <h3 className="border-x border-transparent px-4 text-xs font-medium text-muted-foreground">
          {t('auto.components.settings.serverList.thisComputer', 'This computer')}
        </h3>
        <div className="flex min-h-12 flex-wrap items-center gap-2 rounded-lg border border-border bg-card px-4 py-2">
          <Laptop aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          <div className="min-w-0 flex-1 basis-32">
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="min-w-0 truncate text-sm font-medium">
                {publishedMachineName ??
                  t('auto.components.settings.serverList.thisComputer', 'This computer')}
              </span>
              {isDefault ? (
                <ServerRowTag>
                  {t('auto.components.settings.serverList.defaultChip', 'Default')}
                </ServerRowTag>
              ) : null}
            </div>
            {version ? (
              <p className="truncate text-xs text-muted-foreground">
                {computerVersion(version, t)}
                {target ? (
                  <span className="ms-2 text-status-warning-text">
                    {t(
                      'computers.localUpdate',
                      'This computer ({{name}}) can update to {{version}}',
                      {
                        name: publishedMachineName ?? t('computers.local', 'Local'),
                        version: target
                      }
                    )}
                  </span>
                ) : null}
              </p>
            ) : null}
            {/* Loading and a failed grant list show no state; the dialog offers Retry. */}
            {plan?.expired || activeLinkCount === null ? null : (
              <div className="truncate text-xs text-muted-foreground">
                {desktop.devices?.some((d) => !d.environmentId)
                  ? t('desktopAccess.shared', 'Shared')
                  : activeLinkCount === 0
                    ? t('auto.components.settings.serverList.notShared', 'Not shared')
                    : t(
                        'auto.components.settings.serverList.sharedLinks',
                        'Shared · {{count}} links',
                        {
                          count: activeLinkCount,
                          defaultValue_one: 'Shared · {{count}} link'
                        }
                      )}
              </div>
            )}
          </div>
          {onMakeDefault ? (
            <Button
              size="xs"
              variant="ghost"
              className="max-w-full h-auto whitespace-normal"
              onClick={(e) => onMakeDefault(e.currentTarget)}
            >
              <Star />
              {t(
                'auto.components.settings.serverList.makeLocalDefault',
                'Set as default (create new projects here)'
              )}
            </Button>
          ) : null}
          <DialogTrigger asChild>
            <Button type="button" variant="outline" size="xs" className="shrink-0">
              {!desktop.enabled && activeLinkCount
                ? t('auto.components.settings.serverList.manageShare', 'Manage')
                : t('auto.components.settings.serverList.share', 'Share')}
            </Button>
          </DialogTrigger>
          {plan ? (
            <StudioPlanNotice
              className="w-full ps-6"
              plan={plan}
              expiredMessage={
                <> {t('desktopAccess.stopped', 'Computer connections have stopped.')}</>
              }
            />
          ) : null}
          <ControllingComputers access={desktop} />
        </div>
      </div>
      <DialogContent
        onOpenAutoFocus={desktop.enabled ? (e) => e.preventDefault() : undefined}
        className="sm:max-w-xl"
        scrollable
      >
        <DialogHeader>
          <DialogTitle>
            {t('auto.components.settings.serverList.shareTitle', 'Share this computer')}
          </DialogTitle>
          <DialogDescription>
            {desktop.enabled
              ? t(
                  'desktopAccess.instructions',
                  'Sign in to the same account on the other computer, choose “Add server” → “Connect computer” and paste this pairing code. Once connected, the other computer can control this one.'
                )
              : t(
                  'auto.components.settings.serverList.shareDialogDescriptionRuns',
                  'Anyone with the link can run commands as you on this computer until you revoke it.'
                )}
          </DialogDescription>
        </DialogHeader>
        {desktop.enabled ? (
          <DesktopPanel key={desktop.account} access={desktop}>
            {legacy}
          </DesktopPanel>
        ) : (
          legacy
        )}
        <DialogFooter>
          <Button type="button" variant="outline" size="sm" onClick={() => handleOpenChange(false)}>
            {t('auto.components.settings.serverList.done', 'Done')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
