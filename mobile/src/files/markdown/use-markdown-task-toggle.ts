import { useMemo } from 'react'
import type { MobileChatFileEditing } from '../chat-files/mobile-chat-file-editing'
import { markdownTaskMarks, withTaskToggled } from './mobile-markdown-task-marks'

/** What a press on each line's checkbox does; undefined where nothing can be edited. */
export function useMarkdownTaskToggle(
  editing: MobileChatFileEditing | null,
  content: string
): ((line: number) => (() => void) | undefined) | undefined {
  const taskMarks = useMemo(() => (editing ? markdownTaskMarks(content) : null), [content, editing])
  return useMemo(
    () =>
      editing && taskMarks
        ? (line: number) => {
            const mark = taskMarks.get(line)
            return mark === undefined
              ? undefined
              : () => {
                  // Someone else's words may have come in since these boxes were drawn.
                  if (editing.read().text === content) {
                    editing.edit(withTaskToggled(content, mark))
                    void editing.flush()
                  }
                }
          }
        : undefined,
    [content, editing, taskMarks]
  )
}
