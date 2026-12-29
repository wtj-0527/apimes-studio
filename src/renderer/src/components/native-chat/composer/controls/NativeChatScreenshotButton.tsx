import { useState } from 'react'
import { Scissors } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { useOptionalShortcutLabel } from '@/lib/keyboard/useShortcutLabel'
import { captureScreenshotForChat } from '@/lib/screenshot/capture-screenshot-for-chat'

/** The composer's scissors: pick, mark up and attach a region of this computer's screen. */
export function NativeChatScreenshotButton({
  disabled,
  scopeKey,
  onPress
}: {
  disabled: boolean
  scopeKey: string
  onPress?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [capturing, setCapturing] = useState(false)
  const label = t('screenshot.title', 'Screenshot')
  const shortcut = useOptionalShortcutLabel('chat.screenshot')
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="chat-ghost"
          size="icon-sm"
          aria-label={shortcut ? `${label} ${shortcut}` : label}
          disabled={disabled || capturing}
          onClick={() => {
            onPress?.()
            setCapturing(true)
            void captureScreenshotForChat(scopeKey).finally(() => setCapturing(false))
          }}
          className="pointer-coarse:size-11"
        >
          <Scissors className="size-4" />
        </Button>
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={4}>
        {label}
        {shortcut ? <span className="ml-2 opacity-60">{shortcut}</span> : null}
      </TooltipContent>
    </Tooltip>
  )
}
