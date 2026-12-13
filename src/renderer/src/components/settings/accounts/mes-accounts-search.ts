import type { SettingsSearchEntry } from '../search/settings-search'
import { translate } from '@/i18n/i18n'
import { translateSearchKeyword } from '../search/settings-search-keywords'
import { createLocalizedCatalog } from '@/i18n/localized-catalog'

/** Mes fork layer: the pane holds only APIMes (ApimesAccountsSection), so other providers' entries
 *  would lead search to sections that are not there. */
export const getMesAccountsPaneSearchEntries = createLocalizedCatalog(
  (): SettingsSearchEntry[] => [
    {
      title: translate('mes.apimes.title', 'APIMes'),
      description: translate('mes.apimes.description', 'Your Token Plan key and usage.'),
      keywords: [
        ...translateSearchKeyword('mes.apimes.search.tokenPlan', 'token plan'),
        ...translateSearchKeyword('mes.apimes.search.usage', 'usage'),
        ...translateSearchKeyword('mes.apimes.search.signIn', 'sign in')
      ]
    }
  ]
)
