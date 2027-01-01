import { DropdownMenuCheckboxItem } from '@/components/ui/dropdown-menu'
import { useTranslate } from '@/i18n/use-translate'
import { appStoreActions } from '@/store/actions'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { SettingsSwitchRow } from '../../form-controls/SettingsFormControls'
import { SearchableSetting } from '../../section-layout/SearchableSetting'
import { useComputerAwakeStatus } from './use-computer-awake-status'

function useWifiPreference(battery: boolean) {
  const t = useTranslate()
  const checked = useAppStoreKey('settings', (settings) => settings?.keepWifiActive === true)
  const title = t('settings.keepWifiActive.title', 'Keep Wi-Fi active')
  const description = t(
    'settings.keepWifiActive.description',
    'Lowers delay for phone connections. Does nothing on a wired network.'
  )
  const label =
    checked && battery
      ? [title, t('settings.keepWifiActive.battery', 'Paused on battery')].join(' · ')
      : title
  return {
    title,
    label,
    description,
    checked,
    onChange: (value: boolean | 'indeterminate') => {
      void appStoreActions.updateSettings({ keepWifiActive: value === true })
    }
  }
}

export function WifiActiveMenuItem({ battery }: { battery: boolean }): React.JSX.Element {
  const { checked, onChange, label, description } = useWifiPreference(battery)
  return (
    <DropdownMenuCheckboxItem checked={checked} onCheckedChange={onChange}>
      <span className="flex flex-col">
        <span>{label}</span>
        <span className="text-[11px] font-normal text-muted-foreground">{description}</span>
      </span>
    </DropdownMenuCheckboxItem>
  )
}

export function WifiActiveSetting(): React.JSX.Element | null {
  const { wifi } = useComputerAwakeStatus()
  const { title, ...props } = useWifiPreference(wifi === 'battery')
  if (!wifi) {
    return null
  }
  return (
    <SearchableSetting title={title} description={props.description}>
      <SettingsSwitchRow {...props} />
    </SearchableSetting>
  )
}
