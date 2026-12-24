import { radii, spacing } from '../theme/mobile-theme'
import { themedStyleSheet } from '../theme/themed-styles'
export const homeCardStyles = themedStyleSheet((colors) => ({
  card: {
    marginTop: spacing.lg,
    borderRadius: radii.surface,
    backgroundColor: colors.sheetGroup,
    overflow: 'hidden',
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.lg,
    gap: spacing.sm
  },
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  title: { flex: 1, minWidth: 0, color: colors.textPrimary, fontSize: 15, fontWeight: '600' },
  iconButton: {
    width: 32,
    height: 32,
    borderRadius: radii.control,
    alignItems: 'center',
    justifyContent: 'center'
  },
  body: { maxHeight: 220, overflow: 'hidden' },
  footer: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  more: { color: colors.textMuted, fontSize: 13 },
  button: {
    minHeight: 32,
    justifyContent: 'center',
    paddingHorizontal: spacing.md,
    borderRadius: radii.control,
    backgroundColor: colors.translucentFill
  },
  buttonLabel: { color: colors.accentBlue, fontSize: 15, fontWeight: '600' },
  pressed: { backgroundColor: colors.translucentFill }
}))
