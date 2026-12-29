import { defineFixture } from '../../component-fixtures/component-fixture'
import { getDefaultSettings } from '#shared/orca-profiles/constants'
import { OrcaProfileSignOutConfirmDialog } from './OrcaProfileSignOutConfirmDialog'

export const open = defineFixture({
  width: 560,
  render: () => (
    <div className="h-80">
      <OrcaProfileSignOutConfirmDialog
        open
        onOpenChange={() => {}}
        onConfirm={() => {}}
        signingOut={false}
      />
    </div>
  )
})

export const openChinese = defineFixture({
  ...open,
  store: { settings: { ...getDefaultSettings('/tmp'), uiLanguage: 'zh' } }
})

export const openNarrow = defineFixture({
  ...open,
  width: 360,
  store: { settings: { ...getDefaultSettings('/tmp'), uiLanguage: 'de' } }
})
