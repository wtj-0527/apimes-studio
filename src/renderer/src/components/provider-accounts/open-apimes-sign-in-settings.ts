import { useAppStore } from '@/store'

/** APIMes: Claude Code and Codex sign in through APIMes, so chats send users to its section. */
export function openApimesSignInSettings(): void {
  const { openSettingsTarget, openSettingsPage } = useAppStore.getState()
  openSettingsTarget({ pane: 'accounts', repoId: null, sectionId: 'accounts-apimes' })
  openSettingsPage()
}
