import { Button } from '@/components/ui/button'
import { openPluginsSettings } from '@/components/settings/navigation/open-plugins-settings'
import { useTranslate } from '@/i18n/use-translate'
import { useFileOpenWith } from '@/store/plugins/file-editors/file-open-with'
import { usePluginPanelsStore } from '@/store/plugins/catalog/plugin-contribution-catalog'

/** A line under a file card: why the file isn't shown here, and what to do instead. */
export function BotFileNote({
  text,
  actions
}: {
  text: string
  actions?: { label: string; run: () => void }[]
}): React.JSX.Element {
  return (
    <p className="max-w-80 text-xs text-chat-foreground-faint" role="status">
      {text}
      {actions?.map(({ label, run }) => (
        <Button key={label} variant="link" size="inlineText" className="ml-1.5" onClick={run}>
          {label}
        </Button>
      ))}
    </p>
  )
}

/** Why no plugin opened an Office file; gone as soon as one can. */
export function BotFileNoPluginNote({
  path,
  readOnly,
  onOpenOutside
}: {
  path: string
  readOnly: boolean
  onOpenOutside: () => void
}): React.JSX.Element | null {
  const t = useTranslate()
  const { editors, frameUnavailable } = useFileOpenWith(path, readOnly)
  const listed = usePluginPanelsStore((state) => state.fetchStatus === 'ready')
  if (editors.length > 0) {
    return null
  }
  const openOutside = {
    label: t('components.native-chat.botFile.openWithDefaultApp', 'Open with default app'),
    run: onOpenOutside
  }
  if (!listed) {
    return (
      <BotFileNote
        text={t(
          'components.native-chat.botFile.pluginsUnread',
          'Couldn’t load your plugins, so this file can’t be opened here yet.'
        )}
        actions={[
          {
            label: t('common.retry', 'Retry'),
            run: () => void usePluginPanelsStore.getState().fetchPlugins()
          },
          openOutside
        ]}
      />
    )
  }
  return (
    <BotFileNote
      text={
        frameUnavailable
          ? t(
              'components.native-chat.botFile.pluginNeedsIsolation',
              '{{plugin}} can open this file, but only in an isolated frame, and isolated plugin frames are turned off.',
              { plugin: frameUnavailable.pluginName }
            )
          : t(
              'components.native-chat.botFile.needsPlugin',
              'No enabled plugin can open this file here. Open it with its default app, or turn on a plugin for it.'
            )
      }
      actions={[
        openOutside,
        {
          label: t('components.native-chat.botFile.pluginSettings', 'Plugin settings'),
          run: openPluginsSettings
        }
      ]}
    />
  )
}
