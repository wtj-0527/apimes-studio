// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it } from 'vitest'
import { usePickerOrder } from './use-picker-order'

function picker(mode: 'open' | 'interaction') {
  const root = createRoot(document.createElement('div'))
  let current: ReturnType<typeof usePickerOrder<string>>
  function Probe({ ids }: { ids: string[] }) {
    current = usePickerOrder(ids, (id) => id, mode)
    return null
  }
  return {
    show(...ids: string[]) {
      act(() => root.render(createElement(Probe, { ids })))
      return current.items
    },
    interact: () => act(() => current.freeze()),
    close: () => act(() => root.unmount())
  }
}

it('keeps share groups live until interaction, then preserves the order through reconnects', () => {
  const share = picker('interaction')
  expect(share.show('a', 'b')).toEqual(['a', 'b'])
  expect(share.show('b', 'a')).toEqual(['b', 'a'])
  share.interact()
  expect(share.show('a', 'b')).toEqual(['b', 'a'])
  share.close()
})

it('locks bot link matches as soon as the choices arrive, including relayed computers', () => {
  const link = picker('open')
  link.show()
  expect(link.show('server', 'mac')).toEqual(['server', 'mac'])
  expect(link.show('mac', 'server')).toEqual(['server', 'mac'])
  link.close()
})
