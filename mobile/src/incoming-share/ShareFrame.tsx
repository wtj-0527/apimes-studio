import { useState, type ReactNode } from 'react'
import { Dimensions, KeyboardAvoidingView, Platform, View, useWindowDimensions } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useKeyboardOcclusion } from '../platform/keyboard/keyboard-occlusion'
import { useWindowSafeAreaInsets } from '../layout/side-safe-area'
import { shareBottomPadding } from './share-keyboard'

export function ShareFrame({
  backgroundColor,
  children
}: {
  backgroundColor: string
  children: (compact: boolean, short: boolean) => ReactNode
}) {
  const keyboard = useKeyboardOcclusion()
  const insets = useWindowSafeAreaInsets()
  const { height, fontScale } = useWindowDimensions()
  const [frame, setFrame] = useState(height)
  const android = Platform.OS === 'android'
  const paddingBottom = android
    ? shareBottomPadding(Dimensions.get('screen').height, frame, keyboard, insets.bottom)
    : 0
  const available =
    frame - insets.top - (android ? paddingBottom : Math.max(keyboard, insets.bottom))
  const short = keyboard > 0 && available < 320 * Math.max(1, fontScale)
  return (
    <View
      style={{ flex: 1, backgroundColor, paddingBottom }}
      onLayout={(e) => setFrame(e.nativeEvent.layout.height)}
    >
      <SafeAreaView edges={android ? ['top', 'left', 'right'] : undefined} style={{ flex: 1 }}>
        <KeyboardAvoidingView
          style={{ flex: 1 }}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          {children(keyboard > 0, short)}
        </KeyboardAvoidingView>
      </SafeAreaView>
    </View>
  )
}
