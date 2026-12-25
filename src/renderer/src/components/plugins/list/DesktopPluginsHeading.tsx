import { useTranslate } from '@/i18n/use-translate'
import { PluginListGroup } from './PluginListGroup'

export function DesktopPluginsHeading({
  hostName,
  defaultTitle,
  showOrder,
  note
}: {
  hostName?: string
  defaultTitle: string
  showOrder: boolean
  note: string | null
}) {
  const t = useTranslate()
  return (
    <>
      {hostName && showOrder ? (
        <p className="text-sm leading-5 wrap-anywhere text-muted-foreground">
          {t(
            'desktopPlugins.order',
            'Plugins on {{host}} appear first, followed by plugins on this computer.',
            { host: hostName }
          )}
        </p>
      ) : null}
      <PluginListGroup
        layout="compact"
        title={
          hostName
            ? t('desktopPlugins.hostTitle', 'Plugins on {{host}}', { host: hostName })
            : defaultTitle
        }
        notice={
          <p className="text-xs text-muted-foreground">
            {note ??
              t(
                'auto.components.settings.PluginListEmptyStates.noFilterMatches',
                'No plugins match these filters'
              )}
          </p>
        }
      />
    </>
  )
}
