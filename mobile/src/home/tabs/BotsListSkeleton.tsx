import { View } from 'react-native'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { layout, spacing } from '../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'
import { FeedSkeletonRows } from './FeedSkeletonRows'

const LOADING_ROWS = Array.from({ length: 7 }, () => 64)

/** The Bots tab's list in grey, until its computers answer. */
export function BotsListSkeleton() {
  const styles = useThemedStyles(stylesSheet)
  const t = useMobileTranslation()
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={t('home.bots.loading', 'Loading bots…')}
      style={styles.list}
    >
      <FeedSkeletonRows kind="bots" heights={LOADING_ROWS} card plain revealed pulse={false} />
    </View>
  )
}

const stylesSheet = themedStyleSheet(() => ({
  list: { paddingHorizontal: layout.screenInset, paddingTop: spacing.sm }
}))
