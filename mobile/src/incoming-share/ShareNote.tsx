import { useState } from 'react'
import { TextInput, View, useWindowDimensions } from 'react-native'
import { composerInputStylesSheet } from '../components/composer-input/composer-input-styles'
import { useMobileColors } from '../theme/use-mobile-color-scheme'
import { useThemedStyles } from '../theme/themed-styles'
import { type } from '../theme/mobile-theme'

export function ShareNote({
  short,
  value,
  placeholder,
  onChangeText
}: {
  short: boolean
  value: string
  placeholder: string
  onChangeText: (text: string) => void
}) {
  const colors = useMobileColors()
  const field = useThemedStyles(composerInputStylesSheet)
  const { fontScale } = useWindowDimensions()
  const line = Math.ceil(type.body.lineHeight * fontScale)
  const [height, resize] = useState(0)
  return (
    <View style={field.box}>
      <TextInput
        multiline
        maxLength={4096}
        value={value}
        placeholder={placeholder}
        placeholderTextColor={colors.textSecondary}
        onContentSizeChange={(event) => resize(Math.ceil(event.nativeEvent.contentSize.height))}
        style={[
          type.body,
          {
            color: colors.textPrimary,
            padding: 0,
            outlineWidth: 0,
            height: short ? line : Math.min(line * 3, Math.max(line, height))
          }
        ]}
        onChangeText={onChangeText}
      />
    </View>
  )
}
