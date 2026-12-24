import { recomputeOn } from '../../hooks/recompute-on'
import { useEffect, useSyncExternalStore } from 'react'
import { View, Text, Pressable, Platform } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import { useRpcClientContext } from '../../transport/connection/client-context'
import {
  cancelDownload,
  currentDownload,
  mountDownloads,
  resumeDownload,
  snapshot,
  subscribe
} from './downloads'

export function DownloadStatus() {
  const ctx = useRpcClientContext()
  const colors = useMobileColors()
  const insets = useSafeAreaInsets()
  const t = useMobileTranslation()
  useEffect(() => mountDownloads(ctx), [ctx])
  const version = useSyncExternalStore(subscribe, snapshot)
  const task = recomputeOn([version], () => {
    const current = currentDownload()
    return current
      ? {
          name: current.name,
          key: current.key,
          progress: current.progress,
          paused: current.paused,
          changed: current.changed,
          waiting: current.waiting,
          fallback: current.fallback
        }
      : null
  })
  if (!task) {
    return null
  }
  const p = task.progress
  const percent = p?.total ? Math.floor((100 * p.bytes) / p.total) : 0
  return (
    <View
      style={{
        position: 'absolute',
        bottom: insets.bottom,
        left: 0,
        right: 0,
        paddingHorizontal: 16,
        flexDirection: 'row',
        alignItems: 'center',
        backgroundColor: colors.bgPanel
      }}
    >
      <Text numberOfLines={2} style={{ flex: 1, color: colors.textPrimary }}>
        {task.name} · {percent}%
        {task.fallback ||
        (!task.paused &&
          Platform.OS === 'android' &&
          Number(Platform.Version) < 34 &&
          !task.changed &&
          !task.waiting)
          ? ' · ' +
            t('downloads.restricted', 'If paused by the system, return to the app to resume.')
          : task.changed
            ? ' · ' + t('downloads.changed', 'File changed. Restarted from the beginning.')
            : task.waiting
              ? ' · ' + t('downloads.waiting', 'Waiting for connection')
              : ''}
      </Text>
      {task.paused ? (
        <Pressable style={{ padding: 12 }} onPress={resumeDownload}>
          <Text style={{ color: colors.textPrimary }}>{t('downloads.resume', 'Resume')}</Text>
        </Pressable>
      ) : null}
      <Pressable style={{ padding: 12 }} onPress={() => cancelDownload(task.key)}>
        <Text style={{ color: colors.textPrimary }}>{t('common.cancel', 'Cancel')}</Text>
      </Pressable>
    </View>
  )
}
