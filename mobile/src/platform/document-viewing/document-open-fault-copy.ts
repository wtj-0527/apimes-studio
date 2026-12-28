import type { DocumentOpenFault } from '../../diagnostics/document-open-fault'
import type { Translate } from '../../i18n/mobile-i18n'

function stepCopy({ step, code }: DocumentOpenFault, t: Translate): string | null {
  switch (step) {
    case 'page':
      return t('files.openFault.page', 'stopped on the page')
    case 'request':
      return t('files.openFault.request', 'the phone app refused the request')
    case 'bridge':
      return t('files.openFault.bridge', 'lost between the page and the phone app')
    case 'prepare':
      return t('files.openFault.prepare', 'before the download')
    case 'read':
      return t('files.openFault.read', 'downloading')
    case 'write':
      return t('files.openFault.write', 'saving on the phone')
    case 'launch':
      return t('files.openFault.launch', 'starting the viewer')
    case 'app':
      return code === 'native_verb_failed'
        ? t('files.openFault.noReason', 'the phone app gave no reason')
        : null
  }
}

/** Small print under a failed open: enough for one screenshot to say where it stopped. */
export function documentOpenFaultCopy(fault: DocumentOpenFault, t: Translate): string {
  const versions = [
    fault.app
      ? t('files.openFault.app', 'App {{version}}', { version: fault.app })
      : t('files.openFault.appUnknown', 'App build not reported (older app)'),
    fault.desktop
      ? t('files.openFault.desktop', 'Computer {{version}}', { version: fault.desktop })
      : t('files.openFault.desktopUnknown', 'Computer version unknown'),
    fault.page ? t('files.openFault.pageBuild', 'Page {{version}}', { version: fault.page }) : null
  ]
  return [[fault.code, stepCopy(fault, t), fault.cause, fault.route], versions]
    .map((parts) => parts.filter(Boolean).join(' · '))
    .join('\n')
}
