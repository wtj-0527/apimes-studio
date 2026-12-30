import { AndroidConfig } from 'expo/config-plugins'
import { expect, it } from 'vitest'
import { expo } from '../app.json'

it('removes the installer permission but keeps those of the Relay foreground service', () => {
  const { manifest } = AndroidConfig.Permissions.addBlockedPermissions(
    {
      manifest: {
        queries: [],
        $: { 'xmlns:android': 'http://schemas.android.com/apk/res/android' }
      }
    },
    expo.android.blockedPermissions
  )
  const removed = manifest['uses-permission']?.map(({ $ }) => $['android:name'])
  expect(removed).toContain('android.permission.REQUEST_INSTALL_PACKAGES')
  expect(removed).not.toContain('android.permission.FOREGROUND_SERVICE')
  expect(removed).not.toContain('android.permission.FOREGROUND_SERVICE_REMOTE_MESSAGING')
})
