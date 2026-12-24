// apimes-rename: keep plugin CLI protocol
import { expect, it } from 'vitest'
import { pluginExecutable } from './apimes-plugin-exec'

it('pins direct platform launches to the worker CLI, even with a second installation', () => {
  const win = String.raw`C:\My Profile\plugin-cli\orca.exe`
  expect(pluginExecutable(String.raw`C:\Programs\Orca\resources\bin\ORCA.EXE`, 'win32', win)).toBe(
    win
  )
  expect(
    pluginExecutable(
      '/opt/Orca/resources/bin/orca-ide',
      'linux',
      '/profile/linux-orca-cli-shim/orca'
    )
  ).toBe('/profile/linux-orca-cli-shim/orca')
  expect(
    pluginExecutable(
      '/Applications/Orca.app/Contents/Resources/bin/orca',
      'darwin',
      '/profile/plugin-cli/orca'
    )
  ).toBe('/profile/plugin-cli/orca')
  expect(pluginExecutable('/usr/bin/apimes', 'linux', '/profile/plugin-cli/orca')).toBe(
    '/usr/bin/apimes'
  )
})

it('routes a saved application CLI path without claiming other apimes commands', () => {
  const current = '/Applications/APIMes Studio.app/Contents/Resources/bin/apimes'
  const resolve = (file: string) =>
    pluginExecutable(file, 'darwin', '/profile/plugin-cli/orca', current)
  expect(resolve(current)).toBe('/profile/plugin-cli/orca')
  expect(resolve('apimes')).toBe('apimes')
  expect(resolve('/other/bin/apimes')).toBe('/other/bin/apimes')
  expect(
    pluginExecutable(
      'C:/Studio/bin/APIMES.EXE',
      'win32',
      'private.exe',
      String.raw`C:\Studio\bin\apimes.exe`
    )
  ).toBe('private.exe')
})
