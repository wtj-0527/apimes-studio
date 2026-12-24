import { UpdateDownloadLine } from './UpdateDownloadLine'
import { updateHostStudio } from './host-studio-install'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ActivityIndicator, View } from 'react-native'
import { CircleCheck } from '../../../components/icons/app-icons'
import {
  apimesStudioReleaseNotesUrl,
  apimesUpdateChannel
} from '../../../../../src/shared/apimes/apimes-studio-downloads'
import { ConfirmModal } from '../../../components/sheets/ConfirmModal'
import { ListGroup, ListRow } from '../../../components/list/ListGroup'
import type { Translate } from '../../../i18n/mobile-i18n'
import { useMobileTranslation } from '../../../i18n/use-mobile-translation'
import { DownloadProgressBar } from '../../../mobile-web-shell/presentation/DownloadProgressBar'
import { createDownloadProgressFeed } from '../../../mobile-web-shell/presentation/download-progress-feed'
import { openExternalLink } from '../../../platform/external-links/external-link'
import { SettingsSection } from '../../../settings/settings-screen-frame'
import { spacing, type MobilePalette } from '../../../theme/mobile-theme'
import { useMobileColors } from '../../../theme/use-mobile-color-scheme'
import { useRpcClientContext } from '../../../transport/connection/client-context'
import {
  downloadHostOrcaUpdate,
  refreshHostOrcaRestartImpact,
  restartHostOrcaUpdate,
  settleHostOrcaUpdate
} from './host-orca-update'
import {
  checkHostStudioUpdate,
  forgetHostStudioUpdateCheck,
  useHostStudioUpdateCheck
} from './host-studio-update-check'
import {
  hostStudioRestartConfirmReady,
  hostStudioRestartCounts,
  hostStudioUpdateView,
  type HostStudioUpdateSupport,
  type HostStudioUpdateView
} from './host-studio-update-view'
import { useHostOrcaUpdate } from './use-host-orca-update'
import { hostStudioUpdateFailureLine, hostStudioUpdateFooter } from './host-studio-update-copy'

export function HostStudioUpdateSection(props: {
  hostId: string
  hostName: string
  online: boolean
  installedVersion: string | null
  capabilities: readonly string[]
  support: HostStudioUpdateSupport | undefined
  /** Arrived from a "needs a newer version" notice: check straight away. */
  checkOnOpen?: boolean
}) {
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const connections = useRpcClientContext()
  const { hostId, hostName } = props
  const update = useHostOrcaUpdate(hostId)
  const check = useHostStudioUpdateCheck(hostId)
  const view = hostStudioUpdateView({
    capabilities: props.capabilities,
    support: props.support,
    online: props.online,
    update,
    check
  })
  const [confirming, setConfirming] = useState(false)
  const [preparing, setPreparing] = useState(false)
  const [feed] = useState(createDownloadProgressFeed)
  const percent = view.kind === 'downloading' ? view.percent : 0
  useEffect(() => feed.publish(percent / 100), [feed, percent])

  // A download another client started, or one finished before this visit, is followed from here.
  const followOffered =
    !update.busy &&
    update.entry === null &&
    (update.snapshot?.status.state === 'downloading' ||
      update.snapshot?.status.state === 'downloaded')
  useEffect(() => {
    if (followOffered) {
      void downloadHostOrcaUpdate(connections, hostId, hostName)
    }
  }, [followOffered, connections, hostId, hostName])
  // What this visit reached is shown until it leaves; the next visit starts from the computer's status.
  useEffect(
    () => () => {
      settleHostOrcaUpdate(hostId)
      forgetHostStudioUpdateCheck(hostId)
    },
    [hostId]
  )
  const checkedOnOpen = useRef(false)
  useEffect(() => {
    if (props.checkOnOpen && !checkedOnOpen.current && view.kind === 'idle') {
      checkedOnOpen.current = true
      void checkHostStudioUpdate(connections, hostId)
    }
  }, [props.checkOnOpen, view.kind, connections, hostId])

  const visit = useRef<object | null>(null)
  const eligible = props.online && view.kind !== 'unsupported'
  useLayoutEffect(() => {
    visit.current = eligible ? {} : null
    return () => {
      visit.current = null
    }
  }, [hostId, eligible, connections])
  const offer = view.kind === 'available' ? update.snapshot : null
  useEffect(() => {
    if (offer) {
      void refreshHostOrcaRestartImpact(connections, hostId)
    }
  }, [offer, connections, hostId])
  const startCheck = () => void checkHostStudioUpdate(connections, hostId)
  const download = () => void downloadHostOrcaUpdate(connections, hostId, hostName)
  const openConfirm = () => {
    setPreparing(true)
    void refreshHostOrcaRestartImpact(connections, hostId).finally(() => {
      setPreparing(false)
      setConfirming(true)
    })
  }
  const installed = view.kind === 'updated' ? view.version : props.installedVersion
  const channel = installed ? apimesUpdateChannel(installed) : null
  const counts = hostStudioRestartCounts(update.impact)
  const automatic =
    offer?.pinnedVersionSupported &&
    offer.status.state === 'available' &&
    !offer.status.externallyManaged &&
    !offer.status.automaticDownload &&
    !offer.status.requiredByTeam &&
    counts
  const confirmVersion = view.kind === 'downloaded' ? view.version : ''

  return (
    <>
      <SettingsSection
        title={t('apimes.hostUpdate.title', 'APIMes Studio')}
        footer={hostStudioUpdateFooter(view, t)}
      >
        <ListRow
          key="version"
          title={t('apimes.hostUpdate.version', 'Version')}
          value={installed ?? '—'}
        />
        <ListRow
          key="channel"
          title={t('apimes.hostUpdate.channel', 'Channel')}
          value={
            channel === 'nightly'
              ? t('apimes.hostUpdate.channelNightly', 'Nightly')
              : channel === 'stable'
                ? t('apimes.hostUpdate.channelStable', 'Stable')
                : '—'
          }
        />
        {statusRows({
          view,
          t,
          colors,
          feed,
          busy: update.busy,
          preparing,
          check: startCheck,
          download,
          updateNow: automatic
            ? () => {
                const current = visit.current
                if (current) {
                  void updateHostStudio(
                    connections,
                    hostId,
                    hostName,
                    update,
                    () => current === visit.current
                  )
                }
              }
            : null,
          warning: automatic
            ? t(
                'apimes.hostUpdate.warning',
                'APIMes Studio on {{host}} will restart after downloading. Sessions interrupted: {{sessions}}. Terminals interrupted: {{terminals}}.',
                { host: hostName, ...automatic }
              )
            : null,
          loadingImpact: !update.impact || update.impact.state === 'loading',
          rewait: () => void restartHostOrcaUpdate(connections, hostId),
          openConfirm,
          openNotes: (version) => void openExternalLink(apimesStudioReleaseNotesUrl(version))
        })}
      </SettingsSection>
      <ConfirmModal
        visible={confirming && hostStudioRestartConfirmReady(view, update.impact, update.busy)}
        title={t('apimes.hostUpdate.confirmTitle', 'Restart and install {{version}}?', {
          version: confirmVersion
        })}
        message={t(
          'apimes.hostUpdate.confirmMessage',
          'APIMes Studio on {{host}} will restart, and running sessions and terminals will be interrupted.',
          { host: hostName }
        )}
        details={
          counts && (counts.sessions > 0 || counts.terminals > 0) ? (
            <View style={{ marginTop: spacing.md }}>
              <ListGroup>
                <ListRow
                  key="sessions"
                  title={t('apimes.hostUpdate.confirmSessions', 'Sessions that stop')}
                  value={String(counts.sessions)}
                />
                <ListRow
                  key="terminals"
                  title={t('apimes.hostUpdate.confirmTerminals', 'Terminals that stop')}
                  value={String(counts.terminals)}
                />
              </ListGroup>
            </View>
          ) : null
        }
        confirmLabel={t('apimes.hostUpdate.restartInstall', 'Restart and install')}
        destructive
        onConfirm={() => void restartHostOrcaUpdate(connections, hostId)}
        onCancel={() => setConfirming(false)}
      />
    </>
  )
}

function statusRows(input: {
  view: HostStudioUpdateView
  t: Translate
  colors: MobilePalette
  feed: ReturnType<typeof createDownloadProgressFeed>
  busy: boolean
  preparing: boolean
  check: () => void
  updateNow: (() => void) | null
  warning: string | null
  loadingImpact: boolean
  download: () => void
  rewait: () => void
  openConfirm: () => void
  openNotes: (version: string) => void
}) {
  const { view, t, colors } = input
  const checkLabel = t('apimes.hostUpdate.check', 'Check for updates')
  const spinner = <ActivityIndicator size="small" color={colors.textSecondary} />
  switch (view.kind) {
    case 'unsupported':
    case 'offline':
      return <ListRow key="check" title={checkLabel} accent disabled />
    case 'idle':
      return (
        <ListRow
          key="check"
          title={checkLabel}
          accent
          disabled={input.busy}
          onPress={input.check}
        />
      )
    case 'checking':
      return (
        <ListRow
          key="check"
          title={t('apimes.hostUpdate.checking', 'Checking for updates…')}
          accessory={spinner}
        />
      )
    case 'current':
      return (
        <ListRow
          key="check"
          title={t('apimes.hostUpdate.upToDate', 'Up to date')}
          leading={<CircleCheck size={18} color={colors.statusGreen} />}
          value={t('apimes.hostUpdate.checkAgain', 'Check again')}
          valueColor={colors.accentBlue}
          onPress={input.check}
        />
      )
    case 'available':
      return [
        <ListRow
          key="available"
          title={t('apimes.hostUpdate.available', 'New version {{version}}', {
            version: view.version
          })}
          strong
          {...(view.notes ? { subtitle: view.notes, subtitleLines: 6 } : {})}
        />,
        <ListRow
          key="notes"
          title={t('apimes.hostUpdate.releaseNotes', 'Release notes')}
          navigates
          onPress={() => input.openNotes(view.version)}
        />,
        <ListRow
          key="download"
          {...(input.warning ? { subtitle: input.warning, subtitleLines: 8 } : {})}
          title={
            input.updateNow
              ? t('apimes.hostUpdate.updateNow', 'Update and restart APIMes Studio')
              : t('apimes.hostUpdate.download', 'Download update')
          }
          accent
          wrapTitle
          disabled={input.busy || input.loadingImpact}
          onPress={input.updateNow ?? input.download}
        />
      ]
    case 'downloading':
      return (
        <ListRow
          key="downloading"
          title={
            view.version
              ? t('apimes.hostUpdate.downloading', 'Downloading {{version}}', {
                  version: view.version
                })
              : t('apimes.hostUpdate.downloadingNoVersion', 'Downloading')
          }
          value={t('host.updates.percent', '{{percent}}%', { percent: view.percent })}
          detail={
            <View style={{ marginTop: spacing.sm }}>
              <DownloadProgressBar
                feed={input.feed}
                receivedBytes={view.percent}
                totalBytes={100}
                accessibilityLabel={t('apimes.hostUpdate.downloadingNoVersion', 'Downloading')}
              />
              {view.download && <UpdateDownloadLine download={view.download} />}
            </View>
          }
        />
      )
    case 'downloaded':
      return [
        <ListRow
          key="downloaded"
          title={t('apimes.hostUpdate.downloaded', '{{version}} downloaded', {
            version: view.version
          })}
          leading={<CircleCheck size={18} color={colors.statusGreen} />}
        />,
        <ListRow
          key="restart"
          title={t('apimes.hostUpdate.restartInstall', 'Restart and install')}
          accent
          disabled={input.busy}
          busy={input.preparing}
          {...(input.preparing ? { accessory: spinner } : {})}
          onPress={input.openConfirm}
        />
      ]
    case 'restarting':
      return (
        <ListRow
          key="restarting"
          title={t('apimes.hostUpdate.restarting', 'APIMes Studio is restarting, reconnecting…')}
          wrapTitle
          accessory={spinner}
        />
      )
    case 'updated':
      return (
        <ListRow
          key="updated"
          title={t('apimes.hostUpdate.updated', 'Updated to {{version}}', {
            version: view.version
          })}
          leading={<CircleCheck size={18} color={colors.statusGreen} />}
        />
      )
    case 'failed':
      return [
        <ListRow
          key="failed"
          title={
            view.during === 'check'
              ? t('apimes.hostUpdate.checkFailed', 'Couldn’t check for updates')
              : t('apimes.hostUpdate.updateFailed', 'Couldn’t update')
          }
          subtitle={hostStudioUpdateFailureLine(view.error, t)}
          subtitleColor={colors.statusRed}
          subtitleLines={4}
        />,
        <ListRow
          key="retry"
          title={t('apimes.hostUpdate.tryAgain', 'Try again')}
          accent
          disabled={input.busy}
          onPress={
            view.during === 'update' && view.error === 'remote_update_reconnect_timeout'
              ? input.rewait
              : input.check
          }
        />
      ]
  }
}
