import { UpdateDownloadLine } from '../maintenance/update-card/UpdateDownloadLine'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowUpCircle, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'

import type { UpdateStatus } from '../../../../shared/updater/update-status-types'
import { APIMES_STUDIO_DOWNLOAD_PAGE_URL } from '../../../../shared/apimes/apimes-studio-downloads'
import { useApimesUpdateRequired } from './use-apimes-update-required'

/** States in which nothing is underway, so the gate starts (or offers) a fresh check. */
function isIdle(status: UpdateStatus): boolean {
  return status.state === 'idle' || status.state === 'not-available' || status.state === 'error'
}

function UpdateAction({ status }: { status: UpdateStatus }): React.JSX.Element | null {
  const t = useTranslate()
  const openDownloadPage = (event: React.MouseEvent): void => {
    openAppHttpLink(APIMES_STUDIO_DOWNLOAD_PAGE_URL, { event })
  }
  if (status.state === 'checking') {
    return (
      <Button className="w-full" disabled>
        <Loader2 className="size-4 animate-spin" />
        {t('apimes.updateRequired.checking', 'Checking for the new version…')}
      </Button>
    )
  }
  if (status.state === 'downloading') {
    return (
      <Button
        className="w-full"
        disabled
        aria-label={t('apimes.updateRequired.downloading', 'Downloading {{percent}}%', {
          percent: Math.round(status.percent)
        })}
      >
        <Loader2 className="size-4 animate-spin" />
        <UpdateDownloadLine download={status} percent={status.percent} className="text-inherit" />
      </Button>
    )
  }
  if (status.state === 'downloaded') {
    return (
      <Button className="w-full" onClick={() => void window.api.updater.quitAndInstall()}>
        {t('apimes.updateRequired.install', 'Restart and install {{version}}', {
          version: status.version
        })}
      </Button>
    )
  }
  if (status.state === 'available') {
    // Unsigned Mac builds and system packages cannot install by themselves.
    if (status.externallyManaged) {
      return (
        <Button className="w-full" onClick={openDownloadPage}>
          {t('apimes.update.download', 'Download the new version')}
        </Button>
      )
    }
    return (
      <Button className="w-full" onClick={() => void window.api.updater.download()}>
        {t('apimes.updateRequired.downloadVersion', 'Update to {{version}}', {
          version: status.version
        })}
      </Button>
    )
  }
  return (
    <Button
      className="w-full"
      onClick={() => void window.api.updater.check({ ignoreUpdateDelay: true }).catch(() => {})}
    >
      {t('apimes.updateRequired.check', 'Check for updates')}
    </Button>
  )
}

/** APIMes fork layer: covers the whole window while APIMes requires this install to update (too old
 *  for its channel, or not an official build). APIMes also refuses the device key meanwhile, so
 *  the screen only explains what already happened and offers the way out. */
export function ApimesUpdateRequiredGate(): React.JSX.Element | null {
  const t = useTranslate()
  const required = useApimesUpdateRequired()
  const status = useAppStoreKey('updateStatus')
  const [version, setVersion] = useState('')
  const checked = useRef(false)

  useEffect(() => {
    if (!required) {
      checked.current = false
      return
    }
    void window.api.updater
      .getVersion()
      .then(setVersion)
      .catch(() => {})
    if (!checked.current && isIdle(status)) {
      checked.current = true
      void window.api.updater.check({ ignoreUpdateDelay: true }).catch(() => {})
    }
  }, [required, status])

  if (!required) {
    return null
  }
  const unofficial = required.reason === 'unofficial'
  const body = unofficial
    ? t(
        'apimes.updateRequired.unofficialBody',
        'This copy of APIMes is not an official release, and APIMes no longer serves it. Download the official version from apimes.com and install it; your settings and sessions are kept.'
      )
    : required.minVersion
      ? t(
          'apimes.updateRequired.minVersionBody',
          'APIMes no longer serves this version. Update to {{min}} or newer to keep using APIMes; your settings and sessions are kept.',
          { min: required.minVersion }
        )
      : t(
          'apimes.updateRequired.body',
          'APIMes no longer serves this version. Update APIMes to keep using it; your settings and sessions are kept.'
        )

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="apimes-update-required-title"
      data-testid="apimes-update-required-gate"
      className="fixed inset-0 z-[200] flex flex-col bg-background text-foreground"
    >
      <div className="h-[var(--app-header-height,36px)] w-full shrink-0 [-webkit-app-region:drag]" />
      <div className="flex flex-1 items-center justify-center p-6">
        <div className="w-full max-w-md space-y-5 rounded-xl border border-border bg-card p-6 text-card-foreground shadow-xs">
          <div className="flex size-10 items-center justify-center rounded-lg bg-muted text-muted-foreground">
            <ArrowUpCircle className="size-5" />
          </div>
          <div className="space-y-1.5">
            <h1 id="apimes-update-required-title" className="text-base font-semibold">
              {unofficial
                ? t('apimes.updateRequired.unofficialTitle', 'Install the official APIMes')
                : t('apimes.updateRequired.title', 'Update APIMes to continue')}
            </h1>
            <p className="text-sm leading-5 text-muted-foreground">{body}</p>
            {version ? (
              <p className="text-xs text-muted-foreground">
                {t('apimes.updateRequired.current', 'This copy: {{version}}', { version })}
              </p>
            ) : null}
          </div>
          {status.state === 'error' ? (
            <p role="alert" className="text-xs leading-5 text-destructive">
              {t(
                'apimes.updateRequired.failed',
                'The update did not go through. Try again, or download the new version from the website.'
              )}
            </p>
          ) : null}
          <div className="space-y-2">
            {unofficial ? null : <UpdateAction status={status} />}
            <Button
              variant={unofficial ? 'default' : 'outline'}
              className="w-full"
              onClick={(event) => openAppHttpLink(APIMES_STUDIO_DOWNLOAD_PAGE_URL, { event })}
            >
              {t('apimes.updateRequired.website', 'Download from apimes.com')}
            </Button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  )
}
