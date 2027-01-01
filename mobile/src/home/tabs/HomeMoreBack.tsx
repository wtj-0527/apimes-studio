import { useMemo, type ReactNode } from 'react'
import { Platform, View } from 'react-native'
import { Gesture, GestureDetector } from 'react-native-gesture-handler'
import { runOnJS } from 'react-native-reanimated'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'
import { HomeMoreBackContext } from './MobileHomeTabHeader'

// The strip iOS's own back swipe starts in, so rows that swipe keep the rest.
const EDGE_WIDTH = 24
const START_DISTANCE = 12
const COMMIT_DISTANCE = 60
const COMMIT_VELOCITY = 500

/**
 * Back for a page opened from More: the bar's button, and iPhone's edge swipe, as a Home tab has no native
 * screen to pop.
 */
export function HomeMoreBack(props: { onBack: (() => void) | null; children: ReactNode }) {
  const styles = useThemedStyles(stylesSheet)
  const { onBack } = props
  const gesture = useMemo(
    () =>
      Gesture.Pan()
        .enabled(Platform.OS === 'ios' && onBack !== null)
        .hitSlop({ left: 0, width: EDGE_WIDTH })
        .activeOffsetX(START_DISTANCE)
        .failOffsetY([-START_DISTANCE, START_DISTANCE])
        .onEnd((event) => {
          'worklet'
          const goes =
            event.translationX > COMMIT_DISTANCE ||
            (event.translationX > 0 && event.velocityX > COMMIT_VELOCITY)
          if (goes && onBack) {
            runOnJS(onBack)()
          }
        }),
    [onBack]
  )
  return (
    <HomeMoreBackContext value={onBack}>
      <GestureDetector gesture={gesture}>
        <View style={styles.fill} collapsable={false}>
          {props.children}
        </View>
      </GestureDetector>
    </HomeMoreBackContext>
  )
}

const stylesSheet = themedStyleSheet(() => ({ fill: { flex: 1 } }))
