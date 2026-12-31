import { ActionSheetModal } from '../../../../components/sheets/ActionSheetModal'
import { MobileChatFileVersionsSheet } from '../../../../files/chat-files/MobileChatFileVersionsSheet'
import { useMobileTranslation } from '../../../../i18n/use-mobile-translation'
import type { MobileChatFileCardControls } from './use-mobile-chat-file-card'
import { useMobileChatFileWords } from './use-mobile-chat-file-words'

/** What ⋯ opens, for a card or a picture's long press. */
export function MobileChatFileSheets({
  path,
  controls
}: {
  path: string
  controls: Pick<MobileChatFileCardControls, 'client' | 'name' | 'actions' | 'sheet' | 'setSheet'>
}): React.JSX.Element {
  const t = useMobileTranslation()
  const words = useMobileChatFileWords()
  const { client, name, actions, sheet, setSheet } = controls
  return (
    <>
      <ActionSheetModal
        visible={sheet === 'menu'}
        title={name}
        actions={actions}
        cancelLabel={t('common.cancel', 'Cancel')}
        onClose={() => setSheet((shown) => (shown === 'menu' ? null : shown))}
      />
      {client ? (
        <MobileChatFileVersionsSheet
          visible={sheet === 'versions'}
          client={client}
          path={path}
          words={words}
          onClose={() => setSheet(null)}
        />
      ) : null}
    </>
  )
}
