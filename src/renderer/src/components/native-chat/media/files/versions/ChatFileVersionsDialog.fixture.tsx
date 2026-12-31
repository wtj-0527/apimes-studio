import { setRendererUiLanguage } from '@/i18n/i18n'
import type { ChatFileVersion, ChatFileWriter } from '#shared/chat-files/chat-file-edit'
import {
  defineFixture,
  type ComponentFixture
} from '../../../../../component-fixtures/component-fixture'
import { ChatFileEditLine } from './ChatFileEditLine'
import { ChatFileVersionsDialog } from './ChatFileVersionsDialog'

const UPLOADS = '/Users/you/chat/agent-session-attachments'
const mina: ChatFileWriter = { by: 'device', deviceId: 'd2', account: 'Mina', accountId: 'u2' }

const at = (hours: number, minutes: number): number => new Date().setHours(hours, minutes, 0, 0)
const versions: ChatFileVersion[] = [
  { revision: 3, at: at(14, 32), size: 900, by: { by: 'host' }, current: true },
  { revision: 2, at: at(11, 5), size: 880, by: mina },
  { revision: 0, at: at(9, 18), size: 860, by: { by: 'sent' }, original: true }
]

const history = (language: 'en' | 'zh', kept = versions): ComponentFixture =>
  defineFixture({
    width: 560,
    setup: () => {
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the dialog here only lists versions.
      window.api.runtime.call = (async () => ({
        id: 'versions',
        ok: true,
        result: { versions: kept },
        _meta: { runtimeId: 'fixture' }
      })) as typeof window.api.runtime.call
    },
    interact: async () => {
      await setRendererUiLanguage(language)
      await new Promise((resolve) => setTimeout(resolve, 300))
    },
    render: () => (
      <div className="pt-2" style={{ height: 420 }}>
        <ChatFileEditLine
          edit={{
            path: `${UPLOADS}/x/发布清单.md`,
            name: '发布清单.md',
            revision: 3,
            at: at(14, 32),
            by: { by: 'host' }
          }}
        />
        <ChatFileVersionsDialog
          path={`${UPLOADS}/x/发布清单.md`}
          target={{ kind: 'local' }}
          onClose={() => {}}
        />
      </div>
    )
  })

export const chinese = history('zh')
export const english = history('en')
export const noOriginalChinese = history('zh', [])
export const noOriginalEnglish = history('en', [])
