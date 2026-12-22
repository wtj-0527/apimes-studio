import { Component, type ReactNode } from 'react'
import { Pressable, Text, View } from 'react-native'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { pressedStyle, spacing, typography } from '../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'

type PartErrorBoundaryProps = {
  children: ReactNode
  part?: 'message' | 'section'
  /** False around React.lazy, which replays a failed load however often it is retried. */
  canRetry?: boolean
  /** A failed part draws again when this changes, e.g. on moving to another chat. */
  resetKey?: string | null
  testID?: string
}

type PartErrorBoundaryState = { failed: boolean; resetKey?: string | null }

/** The session check (check-mobile-web-session.mjs) fails on this prefix: a contained fault is still a bug. */
const PART_FAULT_LOG_PREFIX = '[apimes-part-fault]'

/** Keeps a render or chunk-load failure to this part of the page instead of the whole screen. */
export class PartErrorBoundary extends Component<PartErrorBoundaryProps, PartErrorBoundaryState> {
  override state: PartErrorBoundaryState = { failed: false, resetKey: this.props.resetKey }

  static getDerivedStateFromError(): Partial<PartErrorBoundaryState> {
    return { failed: true }
  }

  static getDerivedStateFromProps(
    { resetKey }: PartErrorBoundaryProps,
    state: PartErrorBoundaryState
  ): PartErrorBoundaryState | null {
    return resetKey === state.resetKey ? null : { failed: false, resetKey }
  }

  override componentDidCatch(error: unknown): void {
    console.error(PART_FAULT_LOG_PREFIX, error)
  }

  private readonly retry = (): void => this.setState({ failed: false })

  override render(): ReactNode {
    const { children, part = 'section', canRetry = true, testID } = this.props
    return this.state.failed ? (
      <PartErrorNotice part={part} testID={testID} onRetry={canRetry ? this.retry : undefined} />
    ) : (
      children
    )
  }
}

function PartErrorNotice({
  part,
  testID,
  onRetry
}: {
  part: 'message' | 'section'
  testID?: string
  onRetry?: () => void
}) {
  const styles = useThemedStyles(stylesSheet)
  const t = useMobileTranslation()
  return (
    <View style={styles.row} testID={testID} accessibilityRole="alert">
      <Text style={styles.text}>
        {part === 'message'
          ? t('apimes.partError.message', "This message couldn't be shown")
          : t('apimes.partError.part', "This part couldn't be shown")}
      </Text>
      {onRetry ? (
        <Pressable
          accessibilityRole="button"
          hitSlop={spacing.md}
          style={({ pressed }) => pressed && pressedStyle}
          onPress={onRetry}
        >
          <Text style={styles.retry}>
            {t('components.nativeScreenRecovery.tryAgain', 'Try again')}
          </Text>
        </Pressable>
      ) : null}
    </View>
  )
}

const stylesSheet = themedStyleSheet((colors) => ({
  row: {
    flexShrink: 1,
    minWidth: 0,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm
  },
  text: { flexShrink: 1, color: colors.textSecondary, fontSize: typography.bodySize },
  retry: { color: colors.textPrimary, fontSize: typography.bodySize, fontWeight: '600' }
}))
