import type { SettingsSearchEntry } from '../search/settings-search'
import { translate } from '@/i18n/i18n'
import { translateSearchKeyword } from '../search/settings-search-keywords'
import { createLocalizedCatalog } from '@/i18n/localized-catalog'

/** APIMes fork layer: the pane holds only APIMes (ApimesAccountsSection), so other providers' entries
 *  would lead search to sections that are not there. */
export const getApimesAccountsPaneSearchEntries = createLocalizedCatalog(
  (): SettingsSearchEntry[] => [
    {
      title: translate('apimes.apimes.title', 'APIMes'),
      description: translate('apimes.apimes.description', 'Your Token Plan key and usage.'),
      keywords: [
        ...translateSearchKeyword(['apimes.apimes.search.tokenPlan', 'token plan'], translate),
        ...translateSearchKeyword(['apimes.apimes.search.usage', 'usage'], translate),
        ...translateSearchKeyword(['apimes.apimes.search.signIn', 'sign in'], translate)
      ]
    }
  ]
)
