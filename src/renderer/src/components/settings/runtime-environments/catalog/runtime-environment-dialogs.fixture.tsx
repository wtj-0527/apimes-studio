import { defineFixture } from '../../../../component-fixtures/component-fixture'
import { RuntimeEnvironmentRemoveDialog } from './runtime-environment-dialogs'

export const removeWithUnsavedFiles = defineFixture({
  width: 480,
  setup: () => {
    const nextApi: typeof window.api = Object.create(window.api)
    window.api = Object.assign(nextApi, {
      session: {
        ...window.api.session,
        listUnsavedServerFiles: async () => ['notes.md', 'build.sh']
      }
    })
  },
  render: () => (
    <RuntimeEnvironmentRemoveDialog
      environmentId="gpu-runner"
      name="gpu-runner"
      active={false}
      managed={false}
      offline={false}
      serverReplaced={false}
      onRemove={async () => true}
      onReconnect={async () => true}
      onClose={() => {}}
    />
  )
})
