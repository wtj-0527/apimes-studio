import { getDefaultSettings } from '../../../../shared/orca-profiles/constants'
import { defineFixture } from '../../component-fixtures/component-fixture'
import { RuntimeRepairDialog } from './RuntimeRepairDialog'

const SAMPLE_CODE = 'SampleSampleSampleSampleSampleSampleSample0'
const LONG_NAME = 'Design and Photography Studio — Main Editing Workstation • Production Team'

type Language = 'en' | 'zh' | 'zh-Hant'

/** `claimError` answers a pasted computer code; `text` is typed as it is. */
function repairFixture(
  language: Language,
  { name = 'Mac Mini', text = '', claimError = '', enabled = true } = {}
) {
  return defineFixture({
    width: 560,
    store: { settings: { ...getDefaultSettings('/tmp'), uiLanguage: language } },
    setup() {
      window.api.runtimeEnvironments.desktopRemote = async (command) => {
        if (command.action !== 'claim') {
          return { enabled }
        }
        return claimError ? { enabled, error: claimError } : new Promise(() => {})
      }
    },
    render: () => (
      <div className="h-120">
        <RuntimeRepairDialog open onOpenChange={() => {}} environmentId="fixture" name={name} />
      </div>
    ),
    async interact(frame) {
      const input = frame.ownerDocument.querySelector<HTMLInputElement>(
        '#runtime-repair-access-link'
      )
      if (!input || !text) {
        return
      }
      await new Promise((resolve) => setTimeout(resolve, 100))
      const clipboardData = new DataTransfer()
      clipboardData.setData('text', text)
      const pasted = !input.dispatchEvent(
        new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true })
      )
      if (!pasted) {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, text)
        input.dispatchEvent(new Event('input', { bubbles: true }))
      }
      await new Promise((resolve) => setTimeout(resolve, 50))
      input.form?.requestSubmit()
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
  })
}

export const emptyEn = repairFixture('en')
export const emptyZh = repairFixture('zh')
export const emptyZhHant = repairFixture('zh-Hant')
export const connectingWrappedZh = repairFixture('zh', {
  text: `配对码：${SAMPLE_CODE.slice(0, 20)}\n${SAMPLE_CODE.slice(20)}`
})
export const connectingWithTextZh = repairFixture('zh', {
  text: `配对码：${SAMPLE_CODE}，10 分钟内有效`
})
export const expiredEn = repairFixture('en', { text: SAMPLE_CODE, claimError: 'invite_invalid' })
export const otherComputerZh = repairFixture('zh', {
  text: SAMPLE_CODE,
  claimError: 'different_computer'
})
export const unrecognizedZh = repairFixture('zh', { text: '你好' })
export const phoneCodeZh = repairFixture('zh', { text: 'APM-AB12-CD34' })
export const signedOutZh = repairFixture('zh', { text: SAMPLE_CODE, enabled: false })
export const longNameEn = repairFixture('en', {
  name: LONG_NAME,
  text: 'hello'
})
export const longNameZhHant = repairFixture('zh-Hant', {
  name: LONG_NAME,
  text: SAMPLE_CODE,
  claimError: 'different_computer'
})
