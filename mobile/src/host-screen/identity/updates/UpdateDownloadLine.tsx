import { useEffect, useRef, useState } from 'react'
import { createUpdateDownloadHook } from '../../../../../src/shared/updater/use-update-download'
import type { UpdateDownload } from '../../../../../src/shared/updater/update-status-types'
import { Text } from 'react-native'
import { useMobileTranslation, useMobileUiLocale } from '../../../i18n/use-mobile-translation'
import { spacing, type } from '../../../theme/mobile-theme'
import { useMobileColors } from '../../../theme/use-mobile-color-scheme'

const useUpdateDownload = createUpdateDownloadHook({ useEffect, useRef, useState })

export function UpdateDownloadLine({ download }: { download: UpdateDownload }) {
  const { count, detail } = useUpdateDownload(download, useMobileUiLocale(), useMobileTranslation())
  const colors = useMobileColors()
  if (!count && !detail) {
    return null
  }
  return (
    <Text
      numberOfLines={1}
      adjustsFontSizeToFit
      style={{ ...type.countBadge, marginTop: spacing.xs, color: colors.textSecondary }}
    >
      {[count, detail].filter(Boolean).join(' · ')}
    </Text>
  )
}
