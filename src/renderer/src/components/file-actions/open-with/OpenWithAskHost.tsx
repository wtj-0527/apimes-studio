import { useOpenWithAskStore } from '@/store/plugins/file-editors/open-with-ask'
import { setDefaultAppOpen } from '@/store/plugins/file-editors/open-file-question'
import { OpenWithMenu } from './OpenWithMenu'

setDefaultAppOpen(async (file) => {
  const { openTabFileWithDefaultApp } = await import('./open-tab-file-default-app')
  openTabFileWithDefaultApp(file)
})

/** Shows the question of an open that has no menu of its own: a link, Quick Open, a drop. */
export function OpenWithAskHost(): React.JSX.Element | null {
  const ask = useOpenWithAskStore((state) => state.asks[0])
  return ask ? (
    <OpenWithMenu
      key={ask.id}
      openWith={ask.openWith}
      anchor={ask.anchor}
      onPick={ask.answer}
      onClose={() => ask.answer(null)}
    />
  ) : null
}
