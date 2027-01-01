import { radii, spacing, typography } from '../../../../theme/mobile-theme'
import { themedStyleSheet } from '../../../../theme/themed-styles'
const ICON_SIZE = 36

export const stylesSheet = themedStyleSheet((colors) => ({
  outer: {
    width: '100%',
    maxWidth: 360
  },
  card: {
    width: '100%',
    borderRadius: radii.surface,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    overflow: 'hidden'
  },
  row: {
    minHeight: 58,
    flexDirection: 'row',
    alignItems: 'center'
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
  // One line tall, so a hint that doesn't fit wraps out of sight.
  hintLine: {
    height: typography.metaSize + 6,
    flexDirection: 'row',
    flexWrap: 'wrap',
    columnGap: spacing.xs,
    overflow: 'hidden'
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
  // A 44pt target around a disc in the icon's place.
  playTarget: {
    width: 44,
    height: 44,
    marginLeft: spacing.md - 4,
    marginRight: 6,
    alignItems: 'center',
    justifyContent: 'center'
  },
  playDisc: {
    width: ICON_SIZE,
    height: ICON_SIZE,
    borderRadius: ICON_SIZE / 2,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.textPrimary
  },
  playBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    paddingHorizontal: spacing.md,
    marginTop: -spacing.xs
  },
  slider: {
    flex: 1,
    minWidth: 0
  },
  clock: {
    minWidth: 32,
    textAlign: 'center',
    color: colors.textMuted,
    fontSize: typography.metaSize,
    fontVariant: ['tabular-nums']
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
  noteInside: {
    paddingHorizontal: spacing.md,
    paddingBottom: spacing.sm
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
