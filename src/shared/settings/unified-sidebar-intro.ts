import { isApimesForkActive } from '../branding/apimes-fork-mode'
import type { GlobalSettings } from './global-settings-types'

/** `preview` is no longer written; telemetry still tells it apart. */
export type UnifiedSidebarIntro = 'preview' | 'dismissed'

type IntroSettings = Pick<
  GlobalSettings,
  'experimentalUnifiedSidebar' | 'unifiedSidebarIntro' | 'sidebarSectionsIntro'
> | null

/** Whether to offer the Unified sidebar, once: never in APIMes yet (settings turn it on), never to anyone who already chose, nor to new profiles, which start `dismissed`. */
export function offersUnifiedSidebar(settings: IntroSettings): boolean {
  return (
    !isApimesForkActive() &&
    settings !== null &&
    settings.unifiedSidebarIntro === undefined &&
    settings.experimentalUnifiedSidebar === undefined &&
    (settings.sidebarSectionsIntro === 'ready' || settings.sidebarSectionsIntro === 'dismissed')
  )
}
