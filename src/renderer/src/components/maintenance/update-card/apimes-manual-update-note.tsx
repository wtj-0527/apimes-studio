import { Button } from '../../ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'
import { APIMES_STUDIO_DOWNLOAD_PAGE_URL } from '../../../../../shared/apimes/apimes-studio-downloads'

/** APIMes fork layer: this install cannot apply the update itself (an unsigned Mac build, or a system
 *  package), so the card sends the user to the download page instead of offering "Update". */
export function ApimesManualUpdateNote(): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="flex flex-col gap-2">
      <p className="text-xs leading-relaxed text-muted-foreground">
        {t(
          'apimes.update.manualBody',
          'This copy of APIMes cannot install the update by itself. Download the new version and install it over this one; your settings and sessions are kept.'
        )}
      </p>
      <Button
        variant="default"
        size="sm"
        className="w-full cursor-pointer"
        onClick={(event) => openAppHttpLink(APIMES_STUDIO_DOWNLOAD_PAGE_URL, { event })}
      >
        {t('apimes.update.download', 'Download the new version')}
      </Button>
    </div>
  )
}
