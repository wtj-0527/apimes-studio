import {
  defineFixture,
  type ComponentFixture
} from '../../../../component-fixtures/component-fixture'
import { setRendererUiLanguage } from '@/i18n/i18n'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import { ChatOriginalNotice } from './ChatOriginalNotice'

const path =
  '/Users/you/chat/agent-session-attachments/0b6f2c1e-1a2b-4c3d-8e9f-0a1b2c3d4e5f/发布清单.md'
const file: OpenFile = {
  id: path,
  filePath: path,
  relativePath: '发布清单.md',
  worktreeId: 'wt-gtm',
  runtimeEnvironmentId: 'studio',
  language: 'markdown',
  isDirty: false,
  mode: 'edit',
  readOnly: true
}

/** A chat's file on another computer, which couldn't say whether it takes edits. */
const unchecked = (width: number, language: 'en' | 'zh'): ComponentFixture =>
  defineFixture({
    width,
    store: { openFiles: [file] },
    interact: async () => {
      await setRendererUiLanguage(language)
      await new Promise((resolve) => setTimeout(resolve, 500))
    },
    render: () => (
      <ChatOriginalNotice file={file} reloadContent={() => {}} onSaveCopy={async () => null} />
    )
  })

export const uncheckedChinese = unchecked(760, 'zh')
export const uncheckedEnglish = unchecked(760, 'en')
export const uncheckedNarrowChinese = unchecked(400, 'zh')
export const uncheckedNarrowEnglish = unchecked(400, 'en')
