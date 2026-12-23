import { AndroidConfig } from 'expo/config-plugins'
import { expect, it } from 'vitest'
import { expo } from '../app.json'

it('removes installer and foreground service permissions contributed by Android libraries', () => {
  const { manifest } = AndroidConfig.Permissions.addBlockedPermissions(
    {
      manifest: {
        queries: [],
        $: { 'xmlns:android': 'http://schemas.android.com/apk/res/android' }
      }
    },
    expo.android.blockedPermissions
  )
  for (const name of [
    'android.permission.REQUEST_INSTALL_PACKAGES',
    'android.permission.FOREGROUND_SERVICE_REMOTE_MESSAGING',
    'android.permission.FOREGROUND_SERVICE'
  ]) {
    expect(manifest['uses-permission']).toContainEqual({
      $: { 'android:name': name, 'tools:node': 'remove' }
    })
  }
})
