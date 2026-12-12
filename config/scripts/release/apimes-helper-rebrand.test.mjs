import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  HELPER_RENAMES,
  UPSTREAM_MAC_TEAM_ID,
  helperRenames,
  rebrandText,
  rebrandTree
} from './apimes-helper-rebrand.mjs'

describe('APIMes helper rebrand', () => {
  it('renames helper apps, executables and bundle ids wherever they appear', () => {
    const text =
      "join(resourcesDir, 'Orca Menu Bar.app', 'Contents/MacOS/orca-menu-bar') 'com.stablyai.orca.computer-use'"
    expect(rebrandText('config/x.cjs', text)).toBe(
      "join(resourcesDir, 'APIMes Studio Menu Bar.app', 'Contents/MacOS/apimes-studio-menu-bar') 'com.apimes.studio.computer-use'"
    )
  })

  it('rewrites Orca only inside the computer-use helper copy, not Swift identifiers', () => {
    const swift =
      'import OrcaComputerUseMacOSCore\nlet t = "Orca can use local apps"\nTrustedOrcaApplication.isTrusted()'
    expect(rebrandText('native/computer-use-macos/Sources/A/main.swift', swift)).toBe(
      'import OrcaComputerUseMacOSCore\nlet t = "APIMes Studio can use local apps"\nTrustedOrcaApplication.isTrusted()'
    )
    expect(rebrandText('src/main/x.ts', '"Orca can"')).toBe('"Orca can"')
  })

  it('still finds every token in the tree, so an upstream rename cannot ship Orca names', () => {
    const { hits, changed, renamed } = rebrandTree(resolve(import.meta.dirname, '../../..'), {
      write: false
    })
    for (const [from] of HELPER_RENAMES) {
      expect(hits[from], from).toBeGreaterThan(0)
    }
    expect(changed.some((path) => path.startsWith('src/main/skills/'))).toBe(false)
    // The CLI launcher runs Node from the terminal host's bundle, so it follows the rename.
    expect(changed).toContain('resources/darwin/bin/orca')
    // Renamed references must still find their files: the menu-bar template icons move with them.
    expect(renamed).toEqual(
      expect.arrayContaining([
        [
          'resources/tray/orca-menu-barTemplate.png',
          'resources/tray/apimes-studio-menu-barTemplate.png'
        ],
        [
          'resources/tray/orca-menu-barTemplate@2x.png',
          'resources/tray/apimes-studio-menu-barTemplate@2x.png'
        ]
      ])
    )
  })

  it("pins the APIMes signing team in place of Orca's only for signed builds", () => {
    expect(helperRenames({})).toBe(HELPER_RENAMES)
    expect(helperRenames({ APPLE_TEAM_ID: ' ' })).toBe(HELPER_RENAMES)
    const renames = helperRenames({ APPLE_TEAM_ID: 'ABCDE12345' })
    expect(rebrandText('config/x.cjs', `const T = '${UPSTREAM_MAC_TEAM_ID}'`, renames)).toBe(
      "const T = 'ABCDE12345'"
    )
    const { hits } = rebrandTree(resolve(import.meta.dirname, '../../..'), {
      write: false,
      renames
    })
    expect(hits[UPSTREAM_MAC_TEAM_ID]).toBeGreaterThan(0)
  })
})
