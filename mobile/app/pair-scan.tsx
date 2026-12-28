import { reticleLayout } from '../src/pairing/pairing-scan-reticle-dimensions'
import { useState, useRef, useCallback, useEffect } from 'react'
import {
  AppState,
  View,
  Linking,
  ScrollView,
  StyleSheet,
  type LayoutChangeEvent
} from 'react-native'
import { PairScanFooter } from '../src/pairing/PairScanFooter'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { CameraView, useCameraPermissions } from 'expo-camera'
import { useFocusEffect, useRouter } from 'expo-router'
import { CameraOff, ChevronLeft, CircleAlert, UserRound } from '../src/components/icons/app-icons'
import { usePhoneAccountOn } from '../src/account/phone-account'
import { SheetPrimaryButton } from '../src/components/sheets/SheetPrimaryButton'
import { decodePairingUrl } from '../src/pairing/pairing'
import { getPairingScanErrorMessage } from '../src/pairing/pairing-scan-error-message'
import { takePastedPairingCode } from '../src/pairing/pasted-pairing-code'
import {
  startPreProfilePairing,
  type PreProfilePairingAttempt
} from '../src/pairing/pre-profile-pairing-coordinator'
import type { ConnectionLogEntry } from '../src/diagnostics/connection/connection-log-types'
import { formatConnectionLogHistory } from '../src/diagnostics/connection-diagnostics-report'
import type { PairingOffer } from '../../src/shared/remote-runtime/pairing/mobile-relay-pairing-offer'
import { useRefreshHostClient } from '../src/transport/connection/host-client-hooks'
import { useThemedStyles } from '../src/theme/themed-styles'
import { useMobileTranslation } from '../src/i18n/use-mobile-translation'
import { TextInputModal } from '../src/components/sheets/TextInputModal'
import { NavBar } from '../src/components/nav-bar/NavBar'
import { NavBarButton } from '../src/components/nav-bar/NavBarButton'
import { MobileStateView } from '../src/components/feedback/MobileStateView'
import {
  loadMobileOnboardingSteps,
  mobileOnboardingDestination
} from '../src/onboarding/mobile-onboarding-plan'
import { pairScanStylesSheet } from '../src/pair-scan-styles'
import {
  PAIRING_SUCCESS_HOLD_MS,
  PairingProgress,
  SCAN_DECODE_BEAT_MS,
  ScanReticle,
  waitForBeat
} from '../src/pairing/pairing-visuals'
import { triggerError, triggerSelection, triggerSuccess } from '../src/platform/haptics/haptics'
import { PairingCodeRejectedError } from '../src/pairing/pairing-candidate-race'
import { canRetryPairing, getPairingFailureMessage } from '../src/pairing/pairing-failure-message'
import { resolvePastedPairingCode } from '../src/pairing/review-pair-code-input'

// Bound initial pairing at ~25s (one connect timeout plus retry) so broken routes show an actionable error/log; live RPC retries indefinitely.
const PAIRING_OVERALL_TIMEOUT_MS = 25_000

export default function PairScanScreen() {
  const styles = useThemedStyles(pairScanStylesSheet)
  const t = useMobileTranslation()
  const router = useRouter()
  const refreshHostClient = useRefreshHostClient()
  const insets = useSafeAreaInsets()
  // Feed's Paste code hands its code over in memory; it pairs without the camera.
  const [pastedCode] = useState(takePastedPairingCode)
  const [permission, requestPermission, getPermission] = useCameraPermissions()
  const [status, setStatus] = useState<'scanning' | 'connecting' | 'error'>(() =>
    pastedCode ? 'connecting' : 'scanning'
  )
  const [decoded, setDecoded] = useState(false)
  const [paired, setPaired] = useState(false)
  const [codeExpired, setCodeExpired] = useState(false)
  const [retrying, setRetrying] = useState(false)
  const [retryOffer, setRetryOffer] = useState<PairingOffer | null>(null)
  const [errorMessage, setErrorMessage] = useState('')
  const [pasteVisible, setPasteVisible] = useState(false)
  const [cameraAsked, setCameraAsked] = useState(false)
  // Which way the last code came in, so a failure offers that way again first.
  const [lastCodePasted, setLastCodePasted] = useState(pastedCode !== null)
  const [cameraBounds, setCameraBounds] = useState({ width: 0, height: 0 })
  const [footerHeight, setFooterHeight] = useState(0)
  const [logs, setLogs] = useState<ConnectionLogEntry[]>([])
  const logsRef = useRef<ConnectionLogEntry[]>([])
  const processingRef = useRef(false)
  const mountedRef = useRef(true)
  const activePairingAttemptRef = useRef<PreProfilePairingAttempt | null>(null)
  const [focused, setFocused] = useState(true)
  useFocusEffect(
    useCallback(() => {
      setFocused(true)
      return () => setFocused(false)
    }, [])
  )

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        void getPermission().catch(() => {})
      }
    })
    return () => subscription.remove()
  }, [getPermission])

  const setPairScanRootRef = useCallback((node: unknown): void => {
    if (node !== null) {
      mountedRef.current = true
      return
    }
    // Dispose pairing on route detach: attempts can outlive the visible screen, before passive cleanup.
    mountedRef.current = false
    activePairingAttemptRef.current?.dispose()
    activePairingAttemptRef.current = null
  }, [])

  const handleBarCodeScanned = useCallback(
    ({ data }: { data: string }) => {
      if (processingRef.current) {
        return
      }
      processingRef.current = true
      setRetryOffer(null)
      setLastCodePasted(false)

      const offer = decodePairingUrl(data)
      if (!offer) {
        triggerError()
        setStatus('error')
        setErrorMessage(getPairingScanErrorMessage(data, t))
        processingRef.current = false
        return
      }

      setDecoded(true)
      triggerSelection()
      void waitForBeat(SCAN_DECODE_BEAT_MS).then(() => testAndSave(offer))
    },
    [t]
  )

  const handlePasteSubmit = useCallback(
    (input: string) => {
      setPasteVisible(false)
      if (processingRef.current) {
        return
      }
      processingRef.current = true
      setRetryOffer(null)
      setLastCodePasted(true)
      // A new code’s failure must not show the last attempt’s log.
      logsRef.current = []
      setLogs([])

      // APIMes fork layer: also takes APIMes review codes (review-pair-code-input.ts).
      void resolvePastedPairingCode(input, t, () => setStatus('connecting')).then((result) => {
        if ('offer' in result) {
          void testAndSave(result.offer)
          return
        }
        triggerError()
        setStatus('error')
        setErrorMessage(result.error)
        processingRef.current = false
      })
    },
    [t]
  )

  const pastedCodeHandledRef = useRef(false)
  useEffect(() => {
    if (pastedCode && !pastedCodeHandledRef.current) {
      pastedCodeHandledRef.current = true
      handlePasteSubmit(pastedCode)
    }
  }, [handlePasteSubmit, pastedCode])

  // Scan code already asked for the camera: the system prompt opens with the screen, no Continue page.
  const cameraUndecided = permission !== null && !permission.granted && permission.canAskAgain
  useEffect(() => {
    if (
      cameraUndecided &&
      !cameraAsked &&
      status === 'scanning' &&
      !pasteVisible &&
      !processingRef.current
    ) {
      void requestPermission()
        .catch(() => {})
        .finally(() => setCameraAsked(true))
    }
  }, [cameraAsked, cameraUndecided, pasteVisible, requestPermission, status])

  const handleCameraLayout = useCallback((event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout
    const nextBounds = {
      width: Math.round(width),
      height: Math.round(height)
    }
    setCameraBounds((currentBounds) =>
      currentBounds.width === nextBounds.width && currentBounds.height === nextBounds.height
        ? currentBounds
        : nextBounds
    )
  }, [])

  async function testAndSave(offer: PairingOffer) {
    // A decoded QR waits out the reticle beat; the screen may have left meanwhile.
    if (!mountedRef.current) {
      return
    }
    setRetrying(false)
    setStatus('connecting')
    logsRef.current = []
    setLogs([])
    activePairingAttemptRef.current?.dispose()

    const attempt = startPreProfilePairing({
      offer,
      onRetry: (value) => {
        if (mountedRef.current && activePairingAttemptRef.current === attempt) {
          setRetrying(value)
        }
      },
      timeoutMs: PAIRING_OVERALL_TIMEOUT_MS,
      connectOptions: {
        onLog: (entry) => {
          if (!mountedRef.current || activePairingAttemptRef.current !== attempt) {
            return
          }
          logsRef.current = [...logsRef.current, entry]
          setLogs(logsRef.current)
        }
      }
    })
    activePairingAttemptRef.current = attempt
    try {
      const { hostId } = await attempt.result
      const attemptIsCurrent = activePairingAttemptRef.current === attempt
      attempt.dispose()
      if (activePairingAttemptRef.current === attempt) {
        activePairingAttemptRef.current = null
      }
      if (!mountedRef.current || !attemptIsCurrent) {
        return
      }
      // Re-pair reuses host id; close cached client so it reloads the persisted endpoint/relay (STA-1840).
      refreshHostClient(hostId)
      setPaired(true)
      triggerSuccess()
      const [onboardingSteps] = await Promise.all([
        loadMobileOnboardingSteps(),
        waitForBeat(PAIRING_SUCCESS_HOLD_MS)
      ])
      if (!mountedRef.current) {
        return
      }
      router.replace(mobileOnboardingDestination(onboardingSteps, hostId))
    } catch (err) {
      const timedOut = attempt.timedOut
      const attemptIsCurrent = activePairingAttemptRef.current === attempt
      attempt.dispose()
      if (activePairingAttemptRef.current === attempt) {
        activePairingAttemptRef.current = null
      }
      if (!mountedRef.current || !attemptIsCurrent) {
        return
      }
      setRetryOffer(canRetryPairing(err) ? offer : null)
      setCodeExpired(err instanceof PairingCodeRejectedError)
      triggerError()
      setStatus('error')
      setErrorMessage(
        getPairingFailureMessage({
          screen: 'scan',
          error: err,
          relayUnavailable: attempt.relayUnavailable,
          timedOut,
          timeoutMs: PAIRING_OVERALL_TIMEOUT_MS,
          t
        })
      )
      processingRef.current = false
    }
  }

  function retry() {
    setRetryOffer(null)
    setCodeExpired(false)
    setStatus('scanning')
    setDecoded(false)
    setErrorMessage('')
    logsRef.current = []
    setLogs([])
    processingRef.current = false
  }

  const account = usePhoneAccountOn()
  // Goes back to a sign-in page this one was opened from, rather than stacking a second.
  const signIn = account && !account.account ? () => router.dismissTo('/sign-in') : undefined
  // The sheet opens over whatever is showing; only submitting a code moves on.
  const pasteAction = {
    label: t('app.pairScan.pasteCode', 'Paste code'),
    onPress: () => setPasteVisible(true)
  }
  const scanAction = { label: t('app.pairScan.scanCode', 'Scan code'), onPress: retry }
  // Keep QR guide square even on rectangular iPad previews.
  const reticle = reticleLayout(cameraBounds, footerHeight)

  let body
  if (status === 'connecting') {
    body = (
      <View style={[styles.centered, { paddingBottom: insets.bottom }]}>
        <PairingProgress
          succeeded={paired}
          connectingLabel={
            retrying
              ? t('app.pairing.retrying', 'Slow network. Retrying…')
              : t('app.pairScan.connecting', 'Connecting…')
          }
          labelStyle={styles.connectingText}
        />
      </View>
    )
  } else if (status === 'error') {
    // Scrolls so an opened log never pushes the actions off screen.
    body = (
      <ScrollView contentContainerStyle={styles.scrollFill}>
        <MobileStateView
          icon={CircleAlert}
          title={t('app.pairScan.couldNotPair', 'Couldn’t pair')}
          message={errorMessage}
          details={logs.length > 0 ? formatConnectionLogHistory(logs) : null}
          secondaryAction={
            codeExpired ? null : retryOffer || lastCodePasted ? scanAction : pasteAction
          }
          action={
            retryOffer
              ? {
                  label: t('app.pairing.retry', 'Retry'),
                  onPress: () => void testAndSave(retryOffer)
                }
              : lastCodePasted && !codeExpired
                ? pasteAction
                : scanAction
          }
          bottomInset={insets.bottom}
        />
      </ScrollView>
    )
  } else if (permission && !permission.granted && (!permission.canAskAgain || cameraAsked)) {
    body = (
      <MobileStateView
        icon={CameraOff}
        title={t('app.pairScan.cameraOff', 'Camera is off')}
        message={t(
          'app.pairScan.allowCameraOrPaste',
          'Allow the camera to scan, or paste the code.'
        )}
        secondaryAction={pasteAction}
        action={
          permission.canAskAgain
            ? {
                label: t('app.pairScan.allowCamera', 'Allow camera'),
                onPress: () => void requestPermission()
              }
            : {
                label: t('app.pairScan.openSettings', 'Open Settings'),
                onPress: () => void Linking.openSettings()
              }
        }
        bottomInset={insets.bottom}
      >
        {signIn ? (
          <SheetPrimaryButton
            icon={UserRound}
            label={t('account.signIn.instead', 'Sign in without a code')}
            onPress={signIn}
          />
        ) : null}
      </MobileStateView>
    )
  } else {
    body = (
      <View style={styles.camera} onLayout={handleCameraLayout}>
        {/* Pause camera behind paste sheet or unfocused routes to save power and prevent unnoticed scans. */}
        {permission?.granted && !pasteVisible && focused ? (
          <>
            <CameraView
              style={StyleSheet.absoluteFill}
              facing="back"
              barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
              onBarcodeScanned={decoded ? undefined : handleBarCodeScanned}
            />
            <ScanReticle {...reticle} decoded={decoded} />
          </>
        ) : null}
        <PairScanFooter
          label={pasteAction.label}
          onPaste={pasteAction.onPress}
          onSignIn={signIn}
          onContentHeight={setFooterHeight}
        />
      </View>
    )
  }

  return (
    <View ref={setPairScanRootRef} style={[styles.container, { paddingTop: insets.top }]}>
      <NavBar
        leading={
          <NavBarButton
            icon={ChevronLeft}
            accessibilityLabel={t('common.back', 'Back')}
            onPress={() => router.back()}
          />
        }
        title={status === 'scanning' ? t('app.pairScan.scanCode', 'Scan code') : undefined}
      />
      {body}
      <TextInputModal
        visible={pasteVisible}
        title={t('app.pairScan.pasteCodeTitle', 'Paste pairing code')}
        message={t(
          'app.pairScan.pasteCodeMessage',
          'Copy the code shown under the QR on your computer.'
        )}
        placeholder={t(
          'app.pairScan.pasteCodePlaceholder',
          'apimes-studio://pair?code=... or paste the code'
        )}
        onSubmit={handlePasteSubmit}
        onCancel={() => setPasteVisible(false)}
      />
    </View>
  )
}
