import { toast } from 'sonner'
import { useUpdateRestart } from './use-update-restart'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { ChangelogData } from '../../../../../shared/updater/update-status-types'
import type { RetainedUpdateTarget } from '../../../store/slices/ui/retained-update-target'
import { usePrefersReducedMotion } from '@/hooks/theme/usePrefersReducedMotion'
import { useAppStore } from '../../../store/index'
import { Card } from '../../ui/card'
import { useTranslate } from '@/i18n/use-translate'
import { updaterMessageText } from '@/app-shell/updates/updater-message-copy'
import { UpdateCardStateContent } from './UpdateCardStateContent'
import { buildUpdateCardErrorModel } from './update-card-error-model'
import { getUpdateCardAriaLabel, isUpdateCardVisible } from './update-card-visibility'
import { appStoreActions } from '@/store/actions'

export function UpdateCard(): React.JSX.Element | null {
  const t = useTranslate()
  const status = useAppStore((state) => state.updateStatus)
  const changelog: ChangelogData | null = useAppStore((state) => state.updateChangelog)
  const updateUserInitiatedCycle = useAppStore((state) => state.updateUserInitiatedCycle)
  const dismissedVersion = useAppStore((state) => state.dismissedUpdateVersion)
  const dismissUpdate = appStoreActions.dismissUpdate
  const collapsed = useAppStore((state) => state.updateCardCollapsed)
  const setCollapsed = appStoreActions.setUpdateCardCollapsed
  const { request, impact } = useUpdateRestart(status)
  const dismissAnimationTimerRef = useRef<number | null>(null)
  const collapseAnimationTimerRef = useRef<number | null>(null)
  const [mediaFailed, setMediaFailed] = useState(false)
  const [mediaLoaded, setMediaLoaded] = useState(false)
  const installTarget = useAppStore((state) => state.retainedUpdateTarget)
  const [installFailure, setInstallFailure] = useState<{
    target: RetainedUpdateTarget
    message: string
  } | null>(null)
  const installError = installFailure?.target === installTarget ? installFailure.message : null
  const [compatibilityRelaunching, setCompatibilityRelaunching] = useState(false)
  const [compatibilitySetupError, setCompatibilitySetupError] = useState<string | null>(null)
  const [autoDismissed, setAutoDismissed] = useState(false)
  const [exiting, setExiting] = useState(false)
  const isLocalBuild = status.source === 'local'
  const versionRef = useRef<string | null>(null)
  if ('version' in status && status.version) {
    versionRef.current = status.version
  } else if (
    status.state === 'checking' ||
    status.state === 'idle' ||
    status.state === 'not-available'
  ) {
    versionRef.current = null
  }
  const prevVersionRef = useRef<string | null>(null)
  if (status.state === 'available' && status.version !== prevVersionRef.current) {
    prevVersionRef.current = status.version
    setMediaFailed(false)
    setMediaLoaded(false)
  }
  const prevStateRef = useRef(status.state)
  if (status.state !== prevStateRef.current) {
    prevStateRef.current = status.state
    if (autoDismissed) {
      setAutoDismissed(false)
    }
    if (exiting) {
      setExiting(false)
    }
  }

  const shouldAutoDismissLatest =
    status.state === 'not-available' && 'userInitiated' in status && Boolean(status.userInitiated)
  useEffect(() => {
    if (!shouldAutoDismissLatest) {
      return
    }
    const timer = window.setTimeout(() => setAutoDismissed(true), 3000)
    return () => window.clearTimeout(timer)
  }, [shouldAutoDismissLatest])
  const installRequestPending = useRef(false)
  const requestInstall = useCallback(
    (target: RetainedUpdateTarget | null): void => {
      if (installRequestPending.current) {
        return
      }
      installRequestPending.current = true
      setInstallFailure(null)
      void request()
        .catch((error: unknown) => {
          if (!target) {
            toast.error(t('studioUpdate.changed', 'Update details changed. Review and try again.'))
          }
          if (target) {
            setInstallFailure({
              target,
              message: error instanceof Error ? error.message : String(error)
            })
          }
        })
        .finally(() => {
          installRequestPending.current = false
        })
    },
    [request, t]
  )
  const prefersReducedMotion = usePrefersReducedMotion()
  const clearAnimationTimers = useCallback(() => {
    if (dismissAnimationTimerRef.current !== null) {
      window.clearTimeout(dismissAnimationTimerRef.current)
      dismissAnimationTimerRef.current = null
    }
    if (collapseAnimationTimerRef.current !== null) {
      window.clearTimeout(collapseAnimationTimerRef.current)
      collapseAnimationTimerRef.current = null
    }
  }, [])
  const cardRootRef = useCallback(
    (node: HTMLDivElement | null) => {
      if (node === null) {
        clearAnimationTimers()
      }
    },
    [clearAnimationTimers]
  )
  const cachedVersion = versionRef.current
  if (
    !isUpdateCardVisible({
      status,
      dismissedVersion,
      cachedVersion,
      updateUserInitiatedCycle,
      autoDismissed,
      collapsed
    })
  ) {
    return null
  }

  const handleUpdate = (): void => requestInstall(installTarget)
  const handleClose = (): void => {
    dismissUpdate()
  }
  const handleEnableHttp1Compatibility = (): void => {
    if (compatibilityRelaunching) {
      return
    }
    setCompatibilityRelaunching(true)
    setCompatibilitySetupError(null)
    void window.api.settings
      .set({ electronHttp1CompatibilityMode: true })
      .then(() => window.api.app.relaunch())
      .catch((error) => {
        const message = String((error as Error)?.message ?? error)
        console.error('[updates] failed to enable HTTP/1.1 compatibility:', error)
        setCompatibilitySetupError(
          t(
            'auto.components.UpdateCard.compatibilityModeFailed',
            'Could not enable compatibility mode. {{message}}',
            { message }
          )
        )
        setCompatibilityRelaunching(false)
      })
  }
  const handleInstallRetry = (): void => requestInstall(installTarget)
  const errorCard = buildUpdateCardErrorModel(
    {
      status,
      isLocalBuild,
      cachedVersion,
      installError,
      compatibilityRelaunching,
      compatibilitySetupError,
      onChooseLocalBuild: () => void window.api.updater.check({ localBuild: true }),
      onEnableHttp1Compatibility: handleEnableHttp1Compatibility,
      onRetryDownload: handleUpdate,
      onRecheck: () => void window.api.updater.check({ includePrerelease: false }),
      onInstallRetry: handleInstallRetry,
      // Resolves once quit is requested; a cancelled quit leaves this recovery in place.
      onQuitToInstall: () => void request(true).catch(console.error)
    },
    t
  )
  const linuxPackageRecovery =
    status.state === 'error' && status.recovery?.kind === 'linux-package-install'
      ? { recovery: status.recovery, diagnostic: updaterMessageText(status) }
      : null
  const handleDismissWithAnimation = (): void => {
    if (prefersReducedMotion) {
      handleClose()
      return
    }
    setExiting(true)
    if (dismissAnimationTimerRef.current !== null) {
      window.clearTimeout(dismissAnimationTimerRef.current)
    }
    dismissAnimationTimerRef.current = window.setTimeout(() => {
      dismissAnimationTimerRef.current = null
      handleClose()
    }, 150)
  }
  const handleCollapseWithAnimation = (): void => {
    if (prefersReducedMotion) {
      setCollapsed(true)
      return
    }
    setExiting(true)
    if (collapseAnimationTimerRef.current !== null) {
      window.clearTimeout(collapseAnimationTimerRef.current)
    }
    collapseAnimationTimerRef.current = window.setTimeout(() => {
      collapseAnimationTimerRef.current = null
      setCollapsed(true)
      setExiting(false)
    }, 150)
  }
  const handleKeyDown = (event: React.KeyboardEvent): void => {
    if (event.key !== 'Escape' || (status.state === 'downloaded' && status.requiredByTeam)) {
      return
    }
    event.preventDefault()
    if (
      status.state === 'downloading' ||
      status.state === 'downloaded' ||
      status.state === 'error'
    ) {
      handleCollapseWithAnimation()
    } else {
      handleDismissWithAnimation()
    }
  }

  const cardContent = (
    <UpdateCardStateContent
      impact={impact}
      status={status}
      changelog={changelog}
      errorCard={errorCard}
      linuxPackageRecovery={linuxPackageRecovery}
      isLocalBuild={isLocalBuild}
      prefersReducedMotion={prefersReducedMotion}
      mediaFailed={mediaFailed}
      mediaLoaded={mediaLoaded}
      onMediaError={() => setMediaFailed(true)}
      onMediaLoad={() => setMediaLoaded(true)}
      onUpdate={handleUpdate}
      onInstallRetry={handleInstallRetry}
      onDismiss={handleDismissWithAnimation}
      onCollapse={handleCollapseWithAnimation}
    />
  )

  if (status.state === 'downloaded' && status.teamRestart?.phase === 'countdown') {
    return cardContent
  }

  const animationClass = prefersReducedMotion
    ? ''
    : exiting
      ? 'animate-update-card-exit'
      : 'animate-update-card-enter'
  return (
    <div ref={cardRootRef} className="flex flex-col gap-3">
      <Card
        size="notice"
        role="complementary"
        aria-label={getUpdateCardAriaLabel(status, t)}
        aria-live="polite"
        tabIndex={-1}
        onKeyDown={handleKeyDown}
        className={`relative ${animationClass}`}
      >
        {cardContent}
        {impact && <p className="px-3.5 pb-3 text-xs text-muted-foreground">{impact}</p>}
      </Card>
    </div>
  )
}
