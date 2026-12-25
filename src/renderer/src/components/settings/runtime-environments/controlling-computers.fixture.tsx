import { defineFixture } from '@/component-fixtures/component-fixture'
import { getDefaultSettings } from '../../../../../shared/orca-profiles/constants'
import { ControllingComputers } from './controlling-computers'

export const incoming = defineFixture({
  width: 420,
  store: { settings: { ...getDefaultSettings('/tmp'), uiLanguage: 'zh' } },
  render: () => (
    <div className="bg-background p-4">
      <ControllingComputers
        access={{
          enabled: true,
          devices: [
            { id: 'a', name: '枫叶笔记本', online: true },
            { id: 'b', name: '琥珀工作室', online: true, route: 'peer' },
            { id: 'c', name: '湖畔小主机', online: false },
            { id: 'd', name: '其他电脑', environmentId: 'd' }
          ]
        }}
      />
    </div>
  )
})
