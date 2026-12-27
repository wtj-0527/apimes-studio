import { radii, spacing, typography } from '../../../../theme/mobile-theme'
import { themedStyleSheet } from '../../../../theme/themed-styles'
const ICON_SIZE = 36

export const stylesSheet = themedStyleSheet((colors) => ({
  card: {
    width: '100%',
    maxWidth: 360,
    minHeight: 60,
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: radii.surface,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    overflow: 'hidden'
  },
  body: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: spacing.md,
    paddingLeft: spacing.md
  },
  icon: {
    width: ICON_SIZE,
    height: ICON_SIZE,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.composerControl
  },
  text: {
    flex: 1,
    minWidth: 0
  },
  nameRow: {
    flexDirection: 'row',
    minWidth: 0
  },
  name: {
    color: colors.textPrimary,
    fontSize: typography.bodySize,
    fontWeight: '500'
  },
  stem: {
    flexShrink: 1
  },
  meta: {
    color: colors.textMuted,
    fontSize: typography.metaSize,
    marginTop: 2,
    fontVariant: ['tabular-nums']
  },
  // 44pt: the phone's touch target, the card's height less its border.
  action: {
    width: 44,
    height: 44,
    marginRight: spacing.xs,
    borderRadius: radii.control,
    alignItems: 'center',
    justifyContent: 'center'
  },
  openAction: {
    minWidth: 44,
    height: 44,
    marginRight: spacing.xs,
    paddingHorizontal: spacing.md,
    borderRadius: radii.control,
    alignItems: 'center',
    justifyContent: 'center'
  },
  openText: {
    color: colors.textPrimary,
    fontSize: typography.bodySize,
    fontWeight: '500'
  },
  note: {
    color: colors.textMuted,
    fontSize: typography.metaSize,
    marginTop: spacing.xs
  },
  retry: {
    minHeight: 44,
    alignSelf: 'flex-start',
    justifyContent: 'center'
  },
  track: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: 2,
    backgroundColor: colors.separator
  },
  fill: {
    height: 2,
    backgroundColor: colors.textSecondary
  }
}))
