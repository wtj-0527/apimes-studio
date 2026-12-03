// Mes fork layer (see docs/mes/FORK.md): choose the Windows/Linux window buttons, like Chrome's
// "GTK / Classic" choice. The window is created with its chrome, so a change needs a restart.
import { useState } from 'react'
import { RotateCw } from 'lucide-react'
import type { GlobalSettings } from '../../../../../shared/settings/global-settings-types'
import {
  resolveWindowControlStyle,
  selectableWindowControlStyles,
  type WindowControlStyle
} from '../../../../../shared/app-lifecycle/windows/mes-window-controls'
import { Button } from '../../ui/button'
import { SettingsRow, SettingsSegmentedControl } from '../form-controls/SettingsFormControls'
import type { SettingsSearchEntry } from '../search/settings-search'
import { translateSearchKeyword } from '../search/settings-search-keywords'
import { useMountedRef } from '@/hooks/useMountedRef'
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
        'auto.components.settings.appearance.search.bed343b03e',
        'titlebar',
        { aliases: ['macOS', 'GTK', 'traffic lights'] },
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

function RestartBanner(): React.JSX.Element {
  const t = useTranslate()
  const [relaunching, setRelaunching] = useState(false)
  const mountedRef = useMountedRef()

  const relaunch = async (): Promise<void> => {
    if (relaunching) {
      return
    }
    setRelaunching(true)
    try {
      await window.api.app.relaunch()
    } catch {
      if (mountedRef.current) {
        setRelaunching(false)
      }
    }
  }

  return (
    <div className="flex items-center justify-between gap-3 rounded-md border border-yellow-500/50 bg-yellow-500/10 px-3 py-2.5">
      <div className="min-w-0 flex-1 space-y-0.5">
        <p className="text-sm font-medium text-yellow-700 dark:text-yellow-300">
          {t('auto.components.settings.TerminalWindowSection.c65bb9ce63', 'Restart required')}
        </p>
        <p className="text-xs text-muted-foreground">
          {t(
            'settings.appearance.windowControlStyle.restartDescription',
            'Restart to apply the window button change.'
          )}
        </p>
      </div>
      <Button
        size="sm"
        variant="default"
        className="shrink-0 gap-1.5"
        disabled={relaunching}
        onClick={() => void relaunch()}
      >
        <RotateCw className={`size-3 ${relaunching ? 'animate-spin' : ''}`} />
        {relaunching
          ? t('auto.components.settings.TerminalWindowSection.907131d741', 'Restarting…')
          : t('auto.components.settings.TerminalWindowSection.8abdab9f7c', 'Restart now')}
      </Button>
    </div>
  )
}

/** Desktop Windows/Linux only; the web client cannot recreate the host's window. */
export function MesWindowControlStyleSetting({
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
      {selected !== activeStyle ? <RestartBanner /> : null}
    </>
  )
}
