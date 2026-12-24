import { cn } from '@/lib/class-names'
import {
  ServerRowDetailsToggle,
  isHealthyServerRowStatus,
  type ServerRowStatus
} from '../../host-rows/ServerListRow'
import type React from 'react'
import type { RemoteServerUpdateEntry } from '../../../../../../shared/remote-runtime/host-updates/remote-server-update-coordinator'
import type { Translate } from '@/i18n/use-translate'
import { RemoteServerManualUpdateLabel } from '../updates/RemoteServerManualUpdateLabel'
import { getRuntimeServerOldManualUpdate } from './runtime-server-row-meta'
import {
  getRuntimeServerAvailableUpdateText,
  getRuntimeServerNewerThanAppText,
  getRuntimeServerVersionText
} from './runtime-server-row-presentation'

/** The healthy row's meta line: where it is, its version, and any update it has. */
export function renderRuntimeServerRowInfo(
  {
    location,
    versionText,
    remoteUpdate,
    managedUpdateAvailable
  }: {
    location: string | null
    versionText: string | null
    remoteUpdate: RemoteServerUpdateEntry | undefined
    managedUpdateAvailable: boolean
  },
  t: Translate
): React.JSX.Element | null {
  const availableText =
    getRuntimeServerAvailableUpdateText(remoteUpdate, t) ??
    (managedUpdateAvailable
      ? t('auto.components.settings.RemoteServerUpdateStatus.available', 'Update available')
      : null)
  const availableVersion =
    remoteUpdate?.phase === 'available'
      ? getRuntimeServerVersionText(undefined, remoteUpdate.targetVersion, t)
      : null
  const infoParts = [location, versionText].filter(Boolean)
  const newerThanAppText = getRuntimeServerNewerThanAppText(remoteUpdate, t)
  const oldManualUpdate = getRuntimeServerOldManualUpdate(remoteUpdate, managedUpdateAvailable)
  if (
    !infoParts.length &&
    !availableText &&
    !availableVersion &&
    !newerThanAppText &&
    !oldManualUpdate
  ) {
    return null
  }
  return (
    // Padding offset by negative margin keeps the (?) focus ring inside the clip without moving the line.
    <span className="-my-0.5 -me-0.5 flex min-w-0 flex-1 shrink-100 items-center gap-1 overflow-hidden py-0.5 pe-0.5">
      {infoParts.length > 0 ? (
        <span className="min-w-0 shrink-100 truncate">{infoParts.join(' · ')}</span>
      ) : null}
      {availableVersion ? (
        <span
          className="max-w-full shrink-0 truncate text-status-warning-text"
          title={availableText ?? undefined}
        >
          {t('auto.components.settings.serverList.updateArrow', '→ {{version}}', {
            version: availableVersion
          })}
        </span>
      ) : availableText ? (
        <span
          className="max-w-full shrink-0 truncate text-status-warning-text"
          title={availableText}
        >
          {availableText}
        </span>
      ) : null}
      {newerThanAppText ? (
        <span className="min-w-0 truncate" title={newerThanAppText}>
          {newerThanAppText}
        </span>
      ) : null}
      {oldManualUpdate ? (
        <>
          {infoParts.length > 0 ? (
            <span aria-hidden className="shrink-0">
              ·
            </span>
          ) : null}
          <RemoteServerManualUpdateLabel entry={oldManualUpdate} />
        </>
      ) : null}
    </span>
  )
}

export function ServerProblemInfo({
  problemLine,
  status,
  expanded,
  setExpanded
}: {
  problemLine: { text: string; destructive: boolean }
  status: ServerRowStatus
  expanded: boolean
  setExpanded: React.Dispatch<React.SetStateAction<boolean>>
}) {
  // Narrow rows that already spell out the status leave the full problem to Details.
  const problemYieldsToStatus = !isHealthyServerRowStatus(status)
  return (
    <>
      <span
        className={cn(
          // Shrinks first so the status label before it stays readable.
          'min-w-0 shrink-100 truncate',
          problemLine.destructive && 'text-destructive',
          problemYieldsToStatus && '@max-xs/server-row:hidden'
        )}
      >
        {problemLine.text}
      </span>
      <span
        aria-hidden
        className={cn('shrink-0', problemYieldsToStatus && '@max-xs/server-row:hidden')}
      >
        ·
      </span>
      <ServerRowDetailsToggle expanded={expanded} onToggle={() => setExpanded((v) => !v)} />
    </>
  )
}
