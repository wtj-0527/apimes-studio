import { useCallback } from 'react'
import { AppState } from 'react-native'
import { useFocusEffect } from 'expo-router'
import { subscribeMirroredKey } from '../../storage/mirrored-storage-keys'
import { TERMINAL_SETTINGS_STORAGE_KEYS } from './page-storage-keys'
import { appKey } from '../../storage/app-storage-names'

export function useShellPageStorageRefresh(refresh: () => Promise<unknown>, publish: () => void) {
  useFocusEffect(
    useCallback(() => {
      let focused = true
      const refreshAndPublish = () => {
        void refresh().then(
          () => {
            if (focused) {
              publish()
            }
          },
          (error: unknown) => console.warn('[web-shell] could not refresh page settings', error)
        )
      }
      const stopWatching = TERMINAL_SETTINGS_STORAGE_KEYS.map((key) =>
        subscribeMirroredKey(key, (_value, source) => {
          if (focused && (source === 'persisted' || key === appKey('terminalTextScale'))) {
            publish()
          }
        })
      )
      refreshAndPublish()
      const sub = AppState.addEventListener('change', (state) => {
        if (state === 'active') {
          refreshAndPublish()
        }
      })
      return () => {
        focused = false
        for (const stop of stopWatching) {
          stop()
        }
        sub.remove()
      }
    }, [refresh, publish])
  )
}
