import { Pressable, Text } from 'react-native'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { openExternalLink } from '../platform/external-links/external-link'
import { pressedStyle, type } from '../theme/mobile-theme'
import { useMobileColors } from '../theme/use-mobile-color-scheme'
import { APIMES_STUDIO_PLAN_URL } from './mes-relay-plan-subscribe'

export function MesRelayPlanSubscribeLink() {
  const t = useMobileTranslation()
  const colors = useMobileColors()
  return (
    <Pressable
      accessibilityRole="link"
      hitSlop={RELAY_PLAN_LINK_HIT_SLOP}
      onPress={() => {
        // The external-link seam: a page's own openURL would call window.open, which both shells refuse.
        void openExternalLink(APIMES_STUDIO_PLAN_URL)
      }}
      style={({ pressed }) => [{ alignSelf: 'flex-start' }, pressed && pressedStyle]}
    >
      <Text style={[type.rowSubtitle, { color: colors.accentBlue }]}>
        {t('mes.relayPlan.subscribe', 'Subscribe to Studio')}
      </Text>
    </Pressable>
  )
}

const RELAY_PLAN_LINK_HIT_SLOP = { top: 6, bottom: 6 }
