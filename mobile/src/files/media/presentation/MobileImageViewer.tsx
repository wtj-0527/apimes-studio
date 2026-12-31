import { useEffect, useMemo, useRef, useState, type ComponentType } from 'react'
import {
  ActivityIndicator,
  Animated,
  Easing,
  Platform,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle
} from 'react-native'
import { ChevronLeft, ChevronRight, ImageOff, X } from '../../../components/icons/app-icons'
import { useWindowSafeAreaInsets } from '../../../layout/side-safe-area'
import { spacing, typography } from '../../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../../theme/themed-styles'
import { useMobileColors } from '../../../theme/use-mobile-color-scheme'
import { useMobileTranslation } from '../../../i18n/use-mobile-translation'
import type { PanZoomSize } from '../../../../../src/shared/document-preview/pan-zoom-view'
import { VIEWER_BUTTON_SIZE, ViewerButton, viewerButtonStylesSheet } from './ViewerButton'
import { MobilePanZoomImage } from './MobilePanZoomImage'
import { REDUCED_MOTION_FADE_MS, SHEET_CURVE } from '../../../components/motion/sheet-motion-values'
import { useReduceMotion } from '../../../platform/accessibility/use-reduced-motion'
import { RouteModal } from '../../../navigation/route-modal'
import { useBackClaim } from '../../../navigation/use-back-claim'

const VIEWER_EASING = Easing.bezier(...SHEET_CURVE)
const VIEWER_OPEN_MS = 250
const VIEWER_CLOSE_MS = 200
// A cached image loads within a frame or two; only a real wait shows the spinner.
const LOADING_DELAY_MS = 250

export type ImageViewerActionsProps = {
  uri: string
  buttonStyle: StyleProp<ViewStyle>
  toastInset: number
}

/** Full-screen pan and zoom for images and diagrams, with swipe navigation for galleries. */
export function MobileImageViewer({
  uri,
  label,
  failed = false,
  occurrence,
  size,
  upscale,
  actions: Actions,
  onPrevious,
  onNext,
  onLoad,
  onError,
  onClose
}: {
  /** Null while the image is still being fetched: the viewer waits, and a set can still be stepped. */
  uri: string | null
  label: string
  /** The image will not arrive; one that fails to decode is noticed here. */
  failed?: boolean
  /** Distinguishes separate thumbnails of the same image. */
  occurrence?: object
  /** A drawing's own size; raster images measure themselves. */
  size?: PanZoomSize | null
  /** Let fit enlarge a vector past its natural size. */
  upscale?: boolean
  /** A button beside Close; passed in so diagrams don't pull the share sheet into their bundle. */
  actions?: ComponentType<ImageViewerActionsProps>
  /** In a set of images: steps back or on. Null at that end; both omitted for a lone image. */
  onPrevious?: (() => void) | null
  onNext?: (() => void) | null
  /** The image at `uri` loaded, or could not be decoded. */
  onLoad?: () => void
  onError?: () => void
  onClose: () => void
}): React.JSX.Element {
  const colors = useMobileColors()
  const styles = useThemedStyles(stylesSheet)
  const buttonStyles = useThemedStyles(viewerButtonStylesSheet)
  const t = useMobileTranslation()
  const insets = useWindowSafeAreaInsets()
  const controlsTop = insets.top + spacing.sm
  const stepping = onPrevious !== undefined || onNext !== undefined
  const contentInsets = useMemo(
    () => ({
      top: controlsTop + VIEWER_BUTTON_SIZE + spacing.sm,
      topCornerWidth: stepping ? spacing.lg + 2 * (VIEWER_BUTTON_SIZE + spacing.sm) : 0,
      right: insets.right,
      bottom: insets.bottom,
      left: insets.left
    }),
    [controlsTop, stepping, insets.right, insets.bottom, insets.left]
  )
  const { style, stageStyle, close } = useViewerPresence(onClose)
  const [settled, setSettled] = useState<{ uri: string; loaded: boolean } | null>(null)
  // Keep pointer capture through a host read, but reset pan and zoom when stepping to another image.
  const selection = occurrence ?? uri
  const [attempt, setAttempt] = useState({ of: selection, count: 0 })
  if (attempt.of !== selection) {
    setAttempt({ of: selection, count: attempt.count + 1 })
    setSettled(null)
  }
  const loaded = uri !== null && settled?.uri === uri ? settled.loaded : null
  const state = failed || loaded === false ? 'failed' : loaded ? 'loaded' : 'loading'
  const shownUri = state === 'failed' ? null : uri
  // In the web shell, system Back reaches the shell's claim stack, not this Modal: without a claim it closes the sheet underneath.
  useBackClaim(() => {
    close()
    return true
  })
  return (
    <RouteModal visible transparent animationType="none" onRequestClose={close}>
      <Animated.View style={[styles.backdrop, style]}>
        <Animated.View key={attempt.count} style={[styles.stage, stageStyle]}>
          <MobilePanZoomImage
            uri={shownUri}
            label={label}
            size={size}
            upscale={upscale}
            insets={contentInsets}
            swipe={stepping ? { onPrevious: onPrevious ?? null, onNext: onNext ?? null } : null}
            onLoad={() => {
              if (shownUri) {
                setSettled({ uri: shownUri, loaded: true })
                onLoad?.()
              }
            }}
            onError={() => {
              if (shownUri) {
                setSettled({ uri: shownUri, loaded: false })
                onError?.()
              }
            }}
          />
          {state === 'loading' ? (
            <ViewerLoading />
          ) : state === 'failed' ? (
            <View style={styles.status} pointerEvents="none">
              <ImageOff size={28} color={colors.textSecondary} strokeWidth={1.75} />
              <Text style={styles.statusText}>
                {t('chat.nativeChatImageViewer.imageLoadFailed', "Couldn't load image")}
              </Text>
            </View>
          ) : null}
        </Animated.View>
        {stepping ? (
          <>
            <ViewerButton
              icon={ChevronLeft}
              label={t('chat.nativeChatImageViewer.previousImage', 'Previous image')}
              onPress={onPrevious ?? null}
              style={[styles.floating, { top: controlsTop, left: insets.left + spacing.lg }]}
            />
            <ViewerButton
              icon={ChevronRight}
              label={t('chat.nativeChatImageViewer.nextImage', 'Next image')}
              onPress={onNext ?? null}
              style={[
                styles.floating,
                {
                  top: controlsTop,
                  left: insets.left + spacing.lg + VIEWER_BUTTON_SIZE + spacing.sm
                }
              ]}
            />
          </>
        ) : null}
        <ViewerButton
          icon={X}
          label={t('chat.nativeChatImageViewer.closeImage', 'Close image')}
          onPress={close}
          style={[styles.floating, { top: controlsTop, right: insets.right + spacing.lg }]}
        />
        {Actions && uri && state === 'loaded' ? (
          <Actions
            uri={uri}
            buttonStyle={[
              buttonStyles.button,
              styles.floating,
              {
                top: controlsTop,
                right: insets.right + spacing.lg + VIEWER_BUTTON_SIZE + spacing.sm
              }
            ]}
            toastInset={insets.bottom}
          />
        ) : null}
      </Animated.View>
    </RouteModal>
  )
}

function ViewerLoading(): React.JSX.Element {
  const colors = useMobileColors()
  const styles = useThemedStyles(stylesSheet)
  const t = useMobileTranslation()
  const reducedMotion = useReduceMotion()
  const label = t('chat.nativeChatImageViewer.imageLoading', 'Loading image')
  const shown = useRef(new Animated.Value(0)).current
  useEffect(() => {
    const appearing = Animated.timing(shown, {
      toValue: 1,
      duration: REDUCED_MOTION_FADE_MS,
      delay: LOADING_DELAY_MS,
      useNativeDriver: Platform.OS !== 'web'
    })
    appearing.start()
    return () => appearing.stop()
  }, [shown])
  return (
    <Animated.View
      pointerEvents="none"
      style={[styles.status, { opacity: shown }]}
      accessibilityRole="progressbar"
      accessibilityLabel={label}
    >
      {reducedMotion ? (
        <Text style={styles.statusText}>{label}</Text>
      ) : (
        <ActivityIndicator size="small" color={colors.textMuted} />
      )}
    </Animated.View>
  )
}

function viewerTiming(value: Animated.Value, toValue: number, ms: number, reducedMotion: boolean) {
  return Animated.timing(value, {
    toValue,
    duration: reducedMotion ? REDUCED_MOTION_FADE_MS : ms,
    easing: VIEWER_EASING,
    useNativeDriver: Platform.OS !== 'web'
  })
}

// Grows from the centre while fading in, and shrinks back before the caller unmounts it; a close mid-open turns around from where it is.
function useViewerPresence(onClose: () => void) {
  const reducedMotion = useReduceMotion()
  const shown = useRef(new Animated.Value(0)).current
  const closing = useRef(false)
  useEffect(() => {
    if (closing.current) {
      return
    }
    const opening = viewerTiming(shown, 1, VIEWER_OPEN_MS, reducedMotion)
    opening.start()
    return () => opening.stop()
  }, [reducedMotion, shown])
  const close = () => {
    if (closing.current) {
      return
    }
    closing.current = true
    viewerTiming(shown, 0, VIEWER_CLOSE_MS, reducedMotion).start(({ finished }) => {
      if (finished) {
        onClose()
      }
    })
  }
  const scale = reducedMotion
    ? 1
    : shown.interpolate({ inputRange: [0, 1], outputRange: [0.95, 1] })
  return { style: { opacity: shown }, stageStyle: { transform: [{ scale }] }, close }
}

const stylesSheet = themedStyleSheet((colors) => ({
  backdrop: {
    flex: 1,
    backgroundColor: colors.bgBase
  },
  stage: {
    flex: 1
  },
  // Over the canvas but not in its way: the swipe and pinch surface is underneath.
  status: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm
  },
  statusText: {
    fontSize: typography.bodySize,
    color: colors.textSecondary
  },
  floating: { position: 'absolute' }
}))
