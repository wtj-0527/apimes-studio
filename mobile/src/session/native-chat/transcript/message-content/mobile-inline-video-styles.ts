import { radii, spacing, typography } from '../../../../theme/mobile-theme'
import { themedStyleSheet } from '../../../../theme/themed-styles'

export const PORTRAIT_VIDEO_MAX_HEIGHT = 384

const fill = { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 } as const
// Over a picture, whose brightness the theme doesn't know.
const OVER_PICTURE = 'rgba(0, 0, 0, 0.55)'

export const inlineVideoStylesSheet = themedStyleSheet((colors) => ({
  container: {
    width: '100%',
    gap: spacing.xs
  },
  frame: {
    maxWidth: '100%',
    overflow: 'hidden',
    borderRadius: radii.surface,
    backgroundColor: '#000000'
  },
  landscape: {
    width: '100%'
  },
  play: {
    ...fill,
    alignItems: 'center',
    justifyContent: 'center'
  },
  disc: {
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: OVER_PICTURE
  },
  percent: {
    position: 'absolute',
    bottom: spacing.sm,
    color: '#ffffff',
    fontSize: typography.metaSize,
    fontVariant: ['tabular-nums']
  },
  cover: { ...fill, width: '100%', height: '100%' },
  // A film with no picture to show keeps the look of a file, not of a black screen.
  plain: { backgroundColor: colors.composerControl },
  length: {
    position: 'absolute',
    right: spacing.sm,
    bottom: spacing.sm,
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 6,
    overflow: 'hidden',
    color: '#ffffff',
    backgroundColor: OVER_PICTURE,
    fontSize: typography.metaSize,
    fontVariant: ['tabular-nums']
  },
  actions: {
    position: 'absolute',
    top: 0,
    right: 0,
    flexDirection: 'row'
  },
  // 44pt: the phone's touch target around a smaller disc.
  action: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center'
  },
  actionDisc: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: OVER_PICTURE
  },
  caption: {
    flexDirection: 'row',
    minWidth: 0
  },
  captionText: {
    color: colors.textMuted,
    fontSize: typography.metaSize,
    fontVariant: ['tabular-nums']
  },
  stem: {
    flexShrink: 1
  },
  meta: {
    flexShrink: 0,
    maxWidth: '60%',
    marginLeft: spacing.sm
  }
}))
