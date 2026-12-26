// APIMes fork layer (see docs/apimes/FORK.md): choose the Windows/Linux window buttons, like Chrome's
// "GTK / Classic" choice. The window is created with its chrome, so a change needs a restart.
import type { GlobalSettings } from '../../../../../shared/settings/global-settings-types'
import {
  resolveWindowControlStyle,
  selectableWindowControlStyles,
  type WindowControlStyle
} from '../../../../../shared/app-lifecycle/windows/apimes-window-controls'
import { SettingsRow, SettingsSegmentedControl } from '../form-controls/SettingsFormControls'
import { RestartBanner } from './WindowMaterialSetting'
import type { SettingsSearchEntry } from '../search/settings-search'
import { translateSearchKeyword } from '../search/settings-search-keywords'
import { windowControlStyle as activeStyle } from '@/app-shell/chrome/app-window-chrome'
import { getRendererAppPlatform } from '@/app-shell/platform/renderer-app-platform'
import { translate } from '@/i18n/i18n'
import { useTranslate, type Translate } from '@/i18n/use-translate'

export function getWindowControlStyleEntry(t: Translate = translate): SettingsSearchEntry {
  return {
    title: t('settings.appearance.windowControlStyle.title', 'Window buttons'),
    description: t(
      'settings.appearance.windowControlStyle.description',
      'Style of the close, minimize and maximize buttons. Requires restart.'
    ),
    keywords: [
      ...translateSearchKeyword(
        [
          'auto.components.settings.appearance.search.bed343b03e',
          'titlebar',
          { aliases: ['macOS', 'GTK', 'traffic lights'] }
        ],
        t
      )
    ]
  }
}

function styleLabel(style: WindowControlStyle, t: Translate): string {
  if (style === 'mac') {
    return t('settings.appearance.windowControlStyle.mac', 'macOS')
  }
  if (style === 'classic') {
    return t('settings.appearance.windowControlStyle.classic', 'Classic')
  }
  return t('settings.appearance.windowControlStyle.system', 'System title bar')
}

/** Desktop Windows/Linux only; the web client cannot recreate the host's window. */
export function ApimesWindowControlStyleSetting({
  entry,
  settings,
  updateSettings
}: {
  entry: SettingsSearchEntry
  settings: GlobalSettings
  updateSettings: (updates: Partial<GlobalSettings>) => void
}): React.JSX.Element | null {
  const t = useTranslate()
  const platform = getRendererAppPlatform()
  const selected = resolveWindowControlStyle(settings, platform)
  if (!selected) {
    return null
  }
  return (
    <>
      <SettingsRow
        label={entry.title}
        description={entry.description}
        control={
          <SettingsSegmentedControl
            ariaLabel={entry.title}
            value={selected}
            onChange={(value) => updateSettings({ windowControlStyle: value })}
            options={selectableWindowControlStyles(platform).map((style) => ({
              value: style,
              label: styleLabel(style, t)
            }))}
          />
        }
      />
      {selected !== activeStyle ? (
        <RestartBanner
          description={t(
            'settings.appearance.windowControlStyle.restartDescription',
            'Restart to apply the window button change.'
          )}
        />
      ) : null}
    </>
  )
}
