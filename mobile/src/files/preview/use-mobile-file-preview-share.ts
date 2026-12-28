import { useCallback } from 'react'
import { useFocusEffect, useNavigation } from 'expo-router'
import { useMobileFileExplorerShare } from '../explorer/use-mobile-file-explorer-share'
import { mobileFileMediaMime } from '../media/mobile-file-media'

export type MobileFilePreviewShare = {
  busy: boolean
  failure: { message: string; retryable: boolean } | null
  cancel: () => void
  onPress: () => void
  /** Shares, then says once the phone took the file. */
  handOver: (onShown: () => void) => void
  savingVideo: boolean
  /** Null unless this is a video the phone can save. */
  saveVideo: ((onSaved: () => void) => void) | null
  /** Set after a failed video save, in place of sharing again. */
  retrySaveVideo: (() => void) | null
}

export function useMobileFilePreviewShare(
  scope: string | null,
  worktreeId: string | undefined,
  name: string,
  relativePath: string
): MobileFilePreviewShare | null {
  const sharing = useMobileFileExplorerShare(scope, relativePath ? (worktreeId ?? '') : '')
  const cancel = sharing?.cancel
  const navigation = useNavigation()
  useFocusEffect(useCallback(() => cancel, [cancel]))
  if (!sharing) {
    return null
  }
  const save = mobileFileMediaMime(relativePath)?.startsWith('video/') ? sharing.saveVideo : null
  const saveVideo = save
    ? (onSaved: () => void) => {
        if (navigation.isFocused()) {
          save({ name, relativePath }, onSaved)
        }
      }
    : null
  const handOver = (onShown?: () => void) => {
    if (navigation.isFocused()) {
      sharing.share({ name, relativePath }, onShown)
    }
  }
  const onVideoSaved = sharing.failure?.onVideoSaved
  return {
    busy: sharing.sharing !== null,
    failure: sharing.failure,
    cancel: sharing.cancel,
    onPress: () => handOver(),
    handOver,
    savingVideo: sharing.savingVideo,
    saveVideo,
    retrySaveVideo: saveVideo && onVideoSaved ? () => saveVideo(onVideoSaved) : null
  }
}
