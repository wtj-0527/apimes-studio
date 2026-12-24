import { UpdateDownloadLine } from './UpdateDownloadLine'
import type { RemoteServerUpdaterSnapshot } from '../../../../../src/shared/remote-runtime/host-catalog/remote-server-update'
import { sendStudioAction } from './studio-update-action'
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  apimesStudioReleaseNotesUrl,
  apimesUpdateChannel
} from '../../../../../src/shared/apimes/apimes-studio-downloads'
import {
  canCheckForUpdates,
  cardRestarts,
  delayedUpdateText,
  heldRestartText,
  needsRestartConfirmation,
  updateRestartLabel,
  updateImpactText,
  type UpdateCardSnapshot,
  type CardAction
} from '../../../../../src/shared/updater/update-card'

import { useStudioUpdatePreferences } from './use-studio-update-preferences'
import { ListRow } from '../../../components/list/ListGroup'
import { ConfirmModal } from '../../../components/sheets/ConfirmModal'
import { useMobileTranslation } from '../../../i18n/use-mobile-translation'
import type { Translate } from '../../../i18n/mobile-i18n'
import { SettingsSection } from '../../../settings/settings-screen-frame'
import { useRpcClientContext } from '../../../transport/connection/client-context'
import { openExternalLink } from '../../../platform/external-links/external-link'
import { DownloadProgressBar } from '../../../mobile-web-shell/presentation/DownloadProgressBar'
import { createDownloadProgressFeed } from '../../../mobile-web-shell/presentation/download-progress-feed'

import { useNow } from '../../../hooks/use-now'

export function studioStatus(
  { status: s, support }: RemoteServerUpdaterSnapshot,
  t: Translate,
  now = Date.now()
): string {
  if (
    !support.automatic ||
    (s.state === 'available' && s.externallyManaged) ||
    (s.state === 'downloaded' && s.teamRestart?.phase === 'manual')
  ) {
    return t('studioUpdate.manual', 'Finish this update on the computer.')
  }
  switch (s.state) {
    case 'available':
      return t('apimes.hostUpdate.available', 'New version {{version}}', { version: s.version })
    case 'checking':
      return t('studioUpdate.checking', 'Checking for updates…')
    case 'not-available':
      if (s.unsupportedSystemUpdate) {
        return t('studioUpdate.unsupported', 'Requires macOS {{version}} or later.', {
          version: s.unsupportedSystemUpdate.minimumMacosVersion
        })
      }
      if (s.delayedUpdate) {
        return delayedUpdateText(s.delayedUpdate.version, s.delayedUpdate.availableAt, t)
      }
      return t('apimes.hostUpdate.upToDate', 'Up to date')
    case 'downloading':
      return t('apimes.hostUpdate.downloading', 'Downloading {{version}}', { version: s.version })
    case 'downloaded': {
      if (s.installing) {
        return t('studioUpdate.installing', 'Installing…')
      }
      const r = s.teamRestart
      if (r?.phase === 'countdown') {
        return t('studioUpdate.countdown', 'Restarting in {{seconds}} seconds', {
          seconds: Math.max(0, Math.ceil((r.countdownEndsAt - now) / 1000))
        })
      }
      if (r?.phase === 'waiting-for-agents') {
        return t('studioUpdate.waiting', 'Waiting for active agents before restarting.')
      }
      if (r?.phase === 'retry-next-launch') {
        return t('studioUpdate.next', 'Installation will retry at next launch.')
      }
      if (r) {
        return t('studioUpdate.deadline', 'Restart by {{date}}', {
          date: new Date(r.deadlineAt).toLocaleString()
        })
      }
      if (s.automaticInstallHeld) {
        return heldRestartText(t)
      }
      return t('apimes.hostUpdate.downloaded', '{{version}} downloaded', { version: s.version })
    }
    case 'error':
      if (s.installBlock) {
        const { reason, instances } = s.installBlock
        if (reason === 'busy') {
          return t(
            'studioUpdate.installBusy',
            'Wait for the other update on the computer to finish, then retry here.'
          )
        }
        const pids = instances.map(({ pid }) => pid).join(', ')
        const browser = instances.some(({ kind }) => kind === 'browser')
        const server = instances.some(({ kind }) => kind === 'server')
        return [
          instances.some(({ kind }) => kind === 'unknown' || kind === 'window')
            ? t(
                'studioUpdate.installBlocked',
                'On the computer, close the other app instances (PID {{pids}}), then retry here.',
                { pids }
              )
            : t('studioUpdate.installPids', 'On the computer, check these process IDs: {{pids}}.', {
                pids
              }),
          browser
            ? t(
                'studioUpdate.installBrowser',
                'On the computer, end the listed browser helper in Activity Monitor. If another computer uses this Mac over SSH, update APIMes Studio there too. Then retry here.'
              )
            : '',
          server
            ? t(
                'studioUpdate.installServer',
                'On the computer, stop apimes serve with Ctrl+C in its terminal. For launchd, run apimes serve service uninstall for the affected profile. This disconnects devices. Retry here, then reinstall the service if needed.'
              )
            : ''
        ]
          .filter(Boolean)
          .join(' ')
      }
      return s.message || t('studioUpdate.failed', 'Update failed')
    case 'idle':
      return t('apimes.hostUpdate.check', 'Check for updates')
  }
}

export function StudioUpdateCard({
  hostId,
  hostName,
  online,
  busy,
  snapshot,
  card,
  preferencesSupported,
  checkOnOpen,
  updated
}: {
  hostId: string
  hostName: string
  online: boolean
  busy: boolean
  snapshot: RemoteServerUpdaterSnapshot
  card: UpdateCardSnapshot
  preferencesSupported: boolean
  checkOnOpen: boolean
  updated: boolean
}) {
  const t = useMobileTranslation()
  const connections = useRpcClientContext()
  const s = snapshot.status
  const [pending, setPending] = useState<{
    snapshot: RemoteServerUpdaterSnapshot
    action: CardAction
    message: string
  } | null>(null)
  const [failed, setFailed] = useState(false)
  const target = card.restartVersion
  const [feed] = useState(createDownloadProgressFeed)
  const percent = s.state === 'downloading' ? Math.round(s.percent) : 0
  useEffect(() => feed.publish(percent / 100), [feed, percent])
  const countdown = s.state === 'downloaded' && s.teamRestart?.phase === 'countdown'
  const now = useNow(1000, countdown)
  const send = useCallback(
    async (current: RemoteServerUpdaterSnapshot, action: CardAction | 'check') => {
      setPending(null)
      setFailed(false)
      try {
        await sendStudioAction(connections, hostId, current, action)
      } catch {
        setFailed(true)
      }
    },
    [connections, hostId]
  )
  const checked = useRef(false)
  useEffect(() => {
    if (!checked.current && online) {
      checked.current = true
      if (checkOnOpen && s.state === 'idle' && snapshot.support.automatic) {
        void send(snapshot, 'check')
      }
    }
  }, [checkOnOpen, online, s.state, snapshot, send])
  const labels = {
    update: updateRestartLabel(t),
    retry: t('studioUpdate.retry', 'Retry'),
    cancel: t('studioUpdate.cancel', 'Cancel download'),
    dismiss: t('studioUpdate.dismiss', 'Ignore this version'),
    snooze: t('studioUpdate.later', 'Remind me later'),
    skipDelay: t('studioUpdate.skip', 'Skip delay'),
    check: t('apimes.hostUpdate.check', 'Check for updates')
  }
  const impact = updateImpactText(card.impact, t)
  const actions: (CardAction | 'check')[] = snapshot.support.automatic ? [...card.actions] : []
  if (snapshot.support.automatic && canCheckForUpdates(s, target)) {
    actions.push('check')
  }
  const notes = s.state === 'available' ? s.changelog?.release : null
  const link =
    'version' in s && s.version
      ? notes?.releaseNotesUrl || apimesStudioReleaseNotesUrl(s.version)
      : null
  const preferences = useStudioUpdatePreferences({
    supported: preferencesSupported,
    card,
    disabled: !online || busy,
    save: (change) => sendStudioAction(connections, hostId, snapshot, change)
  })
  const latest = s.state === 'not-available' && !s.delayedUpdate && !s.unsupportedSystemUpdate
  const [hiddenLatest, setHiddenLatest] = useState<string | null>(null)
  useEffect(() => {
    if (!latest) {
      return
    }
    const timer = setTimeout(() => setHiddenLatest(card.revision), 3000)
    return () => clearTimeout(timer)
  }, [latest, card.revision])
  const title = !online
    ? target
      ? t('apimes.hostUpdate.restarting', 'APIMes Studio is restarting, reconnecting…')
      : t('studioUpdate.offline', 'Offline')
    : updated && s.state === 'idle'
      ? t('apimes.hostUpdate.updated', 'Updated to {{version}}', { version: snapshot.appVersion })
      : studioStatus(snapshot, t, now)
  return (
    <>
      <SettingsSection
        title={t('apimes.hostUpdate.title', 'APIMes Studio')}
        footer={
          failed && !updated
            ? t('studioUpdate.changed', 'Update details changed. Review and try again.')
            : s.installOnQuit
              ? t(
                  'studioUpdate.quit',
                  'This update can also install when you quit on the computer.'
                )
              : null
        }
      >
        <ListRow title={t('apimes.hostUpdate.version', 'Version')} value={snapshot.appVersion} />
        <ListRow
          title={t('apimes.hostUpdate.channel', 'Channel')}
          value={
            apimesUpdateChannel(snapshot.appVersion) === 'nightly'
              ? t('apimes.hostUpdate.channelNightly', 'Nightly')
              : t('apimes.hostUpdate.channelStable', 'Stable')
          }
        />
        {preferences.modeRow}
        {preferences.delayRow}
        {(s.state !== 'idle' && (!latest || hiddenLatest !== card.revision)) ||
        !online ||
        updated ||
        !snapshot.support.automatic ? (
          <ListRow
            title={title}
            wrapTitle
            {...(notes ? { subtitle: notes.description, subtitleLines: 6 } : {})}
            {...(s.state === 'downloading'
              ? {
                  value: `${percent}%`,
                  detail: (
                    <>
                      <DownloadProgressBar
                        feed={feed}
                        receivedBytes={percent}
                        totalBytes={100}
                        accessibilityLabel={title}
                      />
                      <UpdateDownloadLine download={s} />
                    </>
                  )
                }
              : {})}
          />
        ) : null}
        {link && /^https:\/\//i.test(link) ? (
          <ListRow
            title={t('apimes.hostUpdate.releaseNotes', 'Release notes')}
            navigates
            onPress={() => void openExternalLink(link)}
          />
        ) : null}
        {actions.map((action) => {
          const restart = cardRestarts(s, action)
          if (action === 'dismiss' && card.dismissed) {
            return null
          }
          return (
            <ListRow
              key={action}
              title={labels[action]}
              accent
              disabled={
                !online || busy || (action === 'check' && card.preferences?.mode === 'disabled')
              }
              wrapTitle
              {...(restart ? { subtitle: impact, subtitleLines: 5 } : {})}
              onPress={() => {
                if (action !== 'check' && restart && needsRestartConfirmation(card.impact)) {
                  setPending({ snapshot, action, message: impact })
                } else {
                  void send(snapshot, action)
                }
              }}
            />
          )
        })}
      </SettingsSection>
      {preferences.pickers}
      <ConfirmModal
        visible={!!pending}
        title={hostName}
        message={pending?.message ?? ''}
        confirmLabel={labels.update}
        destructive
        onConfirm={() => {
          if (pending) {
            void send(pending.snapshot, pending.action)
          }
        }}
        onCancel={() => setPending(null)}
      />
    </>
  )
}
