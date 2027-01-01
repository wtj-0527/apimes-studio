import { useFieldError } from '@/components/ui/field-error'
import { useState } from 'react'
import { toast } from 'sonner'
import { trackBrowserExtensionsWebStoreOpened } from '@/diagnostics/telemetry/browser-extensions-telemetry'
import {
  CHROME_WEB_STORE_HOME_URL,
  CHROME_WEB_STORE_INSTALL_DOWNLOAD_ID
} from '../../../../../../shared/browser/extensions/browser-extension-webstore'
import { TransferLine } from '@/components/transfer-progress/TransferLine'
import { useTranslate } from '@/i18n/use-translate'
import { browserExtensionFailureMessage } from './browser-extension-failure-message'
import { LoadingSpinner } from '../../../ui/LoadingSpinner'
import { Button } from '../../../ui/button'
import { Input } from '../../../ui/input'
import { appStoreActions } from '@/store/actions'

type BrowserExtensionsWebStoreInstallProps = {
  profileId: string
  disabled: boolean
  onFinished: () => void
}

/** "Add from Chrome Web Store": paste a store link or id; main downloads, verifies and asks first. */
export function BrowserExtensionsWebStoreInstall({
  profileId,
  disabled,
  onFinished
}: BrowserExtensionsWebStoreInstallProps): React.JSX.Element {
  const t = useTranslate()
  const [input, setInput] = useState('')
  const [installing, setInstalling] = useState(false)
  const [arrived, setArrived] = useState<{ bytes: number; total: number } | null>(null)
  const openBrowserProfileTab = appStoreActions.openBrowserProfileTabInActiveWorkspace
  const closeSettingsPage = appStoreActions.closeSettingsPage

  const [inputError, setInputError] = useState<{ profileId: string; message: string } | null>(null)
  const field = useFieldError(inputError?.profileId === profileId ? inputError.message : null)
  const install = async (): Promise<void> => {
    if (!input.trim()) {
      setInputError({
        profileId,
        message: t(
          'settings.browser.extensions.failure.invalidWebStoreInput',
          'Paste a Chrome Web Store link or a 32-letter extension ID'
        )
      })
    }
    if (!input.trim() || installing || disabled) {
      return
    }
    setInstalling(true)
    setInputError(null)
    const stopProgress = window.api.browser.onDownloadProgress((event) => {
      if (event.downloadId === CHROME_WEB_STORE_INSTALL_DOWNLOAD_ID) {
        setArrived({ bytes: event.receivedBytes, total: event.totalBytes ?? 0 })
      }
    })
    try {
      const result = await window.api.browser.extensionsInstallFromWebStore({ profileId, input })
      if (result.status === 'installed') {
        setInput('')
        toast.success(
          t('settings.browser.extensions.webStore.added', 'Added {{name}}', {
            name: result.name
          })
        )
      } else if (result.status === 'failed') {
        const message = browserExtensionFailureMessage(t, result)
        if (
          result.failure?.reason === 'invalid-web-store-input' ||
          result.failure?.reason === 'already-added'
        ) {
          setInputError({ profileId, message })
        } else {
          toast.error(message)
        }
      }
    } finally {
      stopProgress()
      setArrived(null)
      setInstalling(false)
      onFinished()
    }
  }

  const openStore = async (): Promise<void> => {
    if (await openBrowserProfileTab(CHROME_WEB_STORE_HOME_URL, profileId)) {
      trackBrowserExtensionsWebStoreOpened('settings')
      closeSettingsPage()
    } else {
      toast.error(
        t(
          'settings.browser.extensions.webStore.openFailed',
          'Open a workspace to browse the Chrome Web Store.'
        )
      )
    }
  }

  return (
    <div className="space-y-2">
      <form
        className="flex items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault()
          void install()
        }}
      >
        <Input
          {...field.props}
          value={input}
          onChange={(event) => {
            setInputError(null)
            setInput(event.target.value)
          }}
          disabled={disabled || installing}
          placeholder={t(
            'settings.browser.extensions.webStore.placeholder',
            'Chrome Web Store link or extension ID'
          )}
          aria-label={t(
            'settings.browser.extensions.webStore.inputLabel',
            'Add from Chrome Web Store'
          )}
          spellCheck={false}
          autoCapitalize="none"
          autoCorrect="off"
          autoComplete="off"
        />
        <Button
          type="submit"
          variant="outline"
          className="w-24 shrink-0"
          disabled={disabled || installing}
        >
          {installing ? <LoadingSpinner className="size-4" /> : null}
          {installing
            ? t('settings.browser.extensions.webStore.adding', 'Adding…')
            : t('settings.browser.extensions.webStore.add', 'Add')}
        </Button>
      </form>
      {field.hint}
      {/* Gone once all of it is here, while the prompt asks. */}
      {arrived && arrived.bytes !== arrived.total ? (
        <TransferLine {...arrived} className="text-xs text-muted-foreground" />
      ) : null}
      <Button
        type="button"
        variant="link"
        size="xs"
        className="-ml-2"
        disabled={disabled}
        onClick={() => void openStore()}
      >
        {t('settings.browser.extensions.webStore.browse', 'Chrome Web Store')}
      </Button>
    </div>
  )
}
