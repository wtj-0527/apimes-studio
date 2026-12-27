import { useState } from 'react'
import { getDefaultSettings } from '../../../../../../shared/orca-profiles/constants'
import { defineFixture } from '../../../../component-fixtures/component-fixture'
import { RuntimeAddServerDialog } from './runtime-add-server-dialog'

function AddDialog({ initial }: { initial: string }): React.JSX.Element {
  const [accessLink, setAccessLink] = useState(initial)
  return (
    <RuntimeAddServerDialog
      connect={async () => true}
      open
      name=""
      accessLink={accessLink}
      busy={false}
      failure={null}
      onNameChange={() => {}}
      onAccessLinkChange={setAccessLink}
      onClose={() => {}}
      onCloseAutoFocus={() => {}}
      onSubmit={() => {}}
    />
  )
}

function addFixture(language: 'en' | 'zh' | 'zh-Hant', accessLink: string) {
  return defineFixture({
    width: 560,
    store: { settings: { ...getDefaultSettings('/tmp'), uiLanguage: language } },
    setup() {
      window.api.runtimeEnvironments.desktopRemote = async () => ({ enabled: true })
    },
    render: () => (
      <div className="h-120">
        <AddDialog initial={accessLink} />
      </div>
    ),
    async interact(frame) {
      await new Promise((resolve) => setTimeout(resolve, 100))
      frame.ownerDocument.querySelector<HTMLFormElement>('[role="dialog"] form')?.requestSubmit()
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
  })
}

export const unrecognizedEn = addFixture('en', 'hello')
export const unrecognizedZh = addFixture('zh', '你好')
export const phoneCodeZhHant = addFixture('zh-Hant', 'APM-AB12-CD34')
