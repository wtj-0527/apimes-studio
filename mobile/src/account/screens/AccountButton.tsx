import type { ReactNode } from 'react'
import { MobilePendingButton } from '../../components/controls/MobilePendingButton'
import { radii, spacing, type } from '../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'

export function AccountButton({
  label,
  icon,
  tone = 'secondary',
  pending,
  disabled,
  onPress
}: {
  label: string
  icon?: ReactNode
  tone?: 'primary' | 'secondary'
  pending?: boolean
  disabled?: boolean
  onPress: () => void
}) {
  const colors = useMobileColors()
  const styles = useThemedStyles(stylesSheet)
  const ink = tone === 'primary' ? colors.bgBase : colors.textPrimary
  return (
    <MobilePendingButton
      label={label}
      numberOfLines={0}
      icon={icon}
      pending={pending}
      disabled={disabled}
      onPress={onPress}
      spinnerColor={ink}
      style={[styles.button, styles[tone]]}
      labelStyle={[styles.label, { color: ink }]}
    />
  )
}

const stylesSheet = themedStyleSheet((colors) => ({
  button: {
    minHeight: 50,
    borderRadius: radii.control,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm
  },
  primary: { backgroundColor: colors.textPrimary },
  secondary: {
    backgroundColor: colors.bgPanel,
    borderWidth: 1,
    borderColor: colors.floatingCardBorder
  },
  label: { ...type.button, fontSize: 16, flexShrink: 1, textAlign: 'center' }
}))
