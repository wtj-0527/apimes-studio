import { petSurface } from '../../../../shared/pets/desktop-pet'
import { useTranslate } from '@/i18n/use-translate'
import { Switch } from '@/components/ui/switch'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { appStoreActions } from '@/store/actions'

export function useDesktopPet(): boolean {
  const enabled = useAppStoreKey('settings', (s) => s?.desktopPet === true)
  return petSurface(enabled, window.api?.pet?.desktopSupported === true) === 'desktop'
}
export function DesktopPetSwitch(): React.JSX.Element {
  const t = useTranslate()
  const checked = useDesktopPet()
  const label = t('pet.desktop', 'Show on desktop')
  const supported = window.api?.pet?.desktopSupported === true
  return (
    <div className="flex items-center justify-between gap-4 text-sm">
      <div>
        {label}
        {!supported && (
          <p className="text-xs text-muted-foreground">
            {t('pet.unsupported', 'This desktop environment is not supported')}
          </p>
        )}
      </div>
      <Switch
        aria-label={label}
        checked={checked}
        disabled={!supported}
        onCheckedChange={(desktopPet) => void appStoreActions.updateSettings({ desktopPet })}
      />
    </div>
  )
}
