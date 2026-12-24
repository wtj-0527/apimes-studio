import { useEffect, useRef, useState } from 'react'
import { createUpdateDownloadHook } from '../../../../../shared/updater/use-update-download'
import type { UpdateDownload } from '../../../../../shared/updater/update-status-types'
import { useTranslate, useIntlLocale } from '@/i18n/use-translate'

const useUpdateDownload = createUpdateDownloadHook({ useEffect, useRef, useState })

export function UpdateDownloadLine({
  download,
  settings = false
}: {
  download: UpdateDownload
  settings?: boolean
}) {
  const { count, detail } = useUpdateDownload(download, useIntlLocale(), useTranslate())
  if (!count && !detail) {
    return null
  }
  return (
    <div className="truncate text-xs text-muted-foreground tabular-nums">
      {count && (
        <span className={settings && detail ? '@max-sm/about-status:hidden' : undefined}>
          {count}
          {detail ? ' · ' : ''}
        </span>
      )}
      {detail}
    </div>
  )
}
