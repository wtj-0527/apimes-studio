// APIMes fork layer (see docs/apimes/FORK.md): macOS-style window buttons for Windows and Linux.
// They sit where macOS draws its native traffic lights (16px in, centered on the 36px titlebar)
// and drive the same window actions as upstream's WindowControls.
import { useEffect, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import './apimes-traffic-lights.css'

function useWindowFocused(): boolean {
  const [focused, setFocused] = useState(() => document.hasFocus())
  useEffect(() => {
    const onFocus = (): void => setFocused(true)
    const onBlur = (): void => setFocused(false)
    window.addEventListener('focus', onFocus)
    window.addEventListener('blur', onBlur)
    return () => {
      window.removeEventListener('focus', onFocus)
      window.removeEventListener('blur', onBlur)
    }
  }, [])
  return focused
}

function useWindowMaximized(): boolean {
  const [maximized, setMaximized] = useState(false)
  useEffect(() => {
    // Seed from main; transition events alone miss startup-maximized windows.
    let cancelled = false
    void window.api.ui.isMaximized().then((value) => {
      if (!cancelled) {
        setMaximized(value)
      }
    })
    const unsubscribe = window.api.ui.onMaximizeChanged(setMaximized)
    return () => {
      cancelled = true
      unsubscribe()
    }
  }, [])
  return maximized
}

export function ApimesTrafficLights(): React.JSX.Element {
  const t = useTranslate()
  const focused = useWindowFocused()
  const maximized = useWindowMaximized()
  return (
    <div className="apimes-traffic-lights" data-focused={focused ? '' : undefined}>
      <button
        type="button"
        className="apimes-traffic-light apimes-traffic-light-close"
        aria-label={t('auto.App.e960d18540', 'Close')}
        // Request main's close event so terminal confirmation runs; sandboxed window.close is unreliable.
        onClick={() => window.api.ui.requestClose()}
      >
        <svg viewBox="0 0 12 12" aria-hidden>
          <path d="M3.5 3.5l5 5M8.5 3.5l-5 5" />
        </svg>
      </button>
      <button
        type="button"
        className="apimes-traffic-light apimes-traffic-light-minimize"
        aria-label={t('auto.App.bbb7f90669', 'Minimize')}
        onClick={() => window.api.ui.minimize()}
      >
        <svg viewBox="0 0 12 12" aria-hidden>
          <path d="M2.75 6h6.5" />
        </svg>
      </button>
      <button
        type="button"
        className="apimes-traffic-light apimes-traffic-light-maximize"
        aria-label={
          maximized ? t('auto.App.66f0a552e5', 'Restore') : t('auto.App.c9d6f98459', 'Maximize')
        }
        onClick={() => window.api.ui.maximize()}
      >
        <svg viewBox="0 0 12 12" aria-hidden>
          {maximized ? (
            <path className="apimes-traffic-light-fill" d="M6.2 2.6v3.2h3.2zM5.8 9.4V6.2H2.6z" />
          ) : (
            <path
              className="apimes-traffic-light-fill"
              d="M3.4 3.4h4.1L3.4 7.5zM8.6 8.6H4.5l4.1-4.1z"
            />
          )}
        </svg>
      </button>
    </div>
  )
}
