import { createRoot } from 'react-dom/client'
import './assets/main.css'
import type { ScreenshotOverlayBridge } from '#shared/screenshot/screenshot-contract'
import { ScreenshotEditor } from './components/screenshot/ScreenshotEditor'
import { TooltipProvider } from './components/ui/tooltip'
import { setRendererUiLanguage } from './i18n/i18n'

declare const screenshotOverlay: ScreenshotOverlayBridge

const root = createRoot(document.getElementById('root')!)
screenshotOverlay.onFrame(async (frame) => {
  document.documentElement.classList.toggle('dark', frame.dark)
  // English labels are better than no screenshot when a catalog can't load.
  await setRendererUiLanguage(frame.language).catch(() => {})
  const render = (): void =>
    root.render(
      <TooltipProvider>
        <ScreenshotEditor
          frame={frame}
          screen={{ width: window.innerWidth, height: window.innerHeight }}
          onPainted={screenshotOverlay.painted}
          onClaim={screenshotOverlay.claim}
          onFinish={screenshotOverlay.finish}
          onCancel={screenshotOverlay.cancel}
        />
      </TooltipProvider>
    )
  // Showing the window on a display of another scale can settle its size late.
  window.addEventListener('resize', render)
  render()
})
