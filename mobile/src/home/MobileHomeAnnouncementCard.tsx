import { useState } from 'react'
import { Megaphone, X } from '../components/icons/app-icons'
import { Pressable, Text, View } from 'react-native'
import { MobileMarkdown } from '../components/markdown/MobileMarkdown'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { homeCardStyles } from './home-card-styles'
import { useThemedStyles } from '../theme/themed-styles'
import { useMobileColors } from '../theme/use-mobile-color-scheme'
import type { RpcClient } from '../transport/rpc/rpc-client-contract'
import { useHomeAnnouncements } from './use-home-announcements'

/** APIMes fork layer: the newest unread apimes.com announcement on Home. "Got it" marks it read for
 *  the account; the cross hides it until the app restarts. */
export function MobileHomeAnnouncementCard(props: { client: RpcClient | null; active: boolean }) {
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const styles = useThemedStyles(homeCardStyles)
  const { unread, markRead } = useHomeAnnouncements(props.client, props.active)
  const [hidden, setHidden] = useState<ReadonlySet<number>>(() => new Set())
  const shown = unread.filter((item) => !hidden.has(item.id))
  const current = shown[0]
  if (!current) {
    return null
  }
  return (
    <View style={styles.card}>
      <View style={styles.header}>
        <Megaphone size={18} color={colors.accentBlue} />
        <Text style={styles.title} numberOfLines={2}>
          {current.title}
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('apimes.announcements.hide', 'Hide')}
          hitSlop={8}
          style={({ pressed }) => [styles.iconButton, pressed && styles.pressed]}
          onPress={() => setHidden((ids) => new Set(ids).add(current.id))}
        >
          <X size={17} color={colors.textMuted} />
        </Pressable>
      </View>
      <View style={styles.body}>
        <MobileMarkdown content={current.content} />
      </View>
      <View style={styles.footer}>
        <Text style={styles.more}>
          {shown.length > 1
            ? t('apimes.announcements.more', '{{count}} more', { count: shown.length - 1 })
            : ''}
        </Text>
        <Pressable
          accessibilityRole="button"
          style={({ pressed }) => [styles.button, pressed && styles.pressed]}
          onPress={() => markRead(current.id)}
        >
          <Text style={styles.buttonLabel}>{t('apimes.announcements.gotIt', 'Got it')}</Text>
        </Pressable>
      </View>
    </View>
  )
}
