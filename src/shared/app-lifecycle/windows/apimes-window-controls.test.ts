import { describe, expect, it } from 'vitest'
import {
  formatWindowControlsArgument,
  parseWindowControlsArgument,
  resolveWindowControlStyle,
  selectableWindowControlStyles,
  type ApimesWindowControlSettings
} from './apimes-window-controls'

describe('APIMes window controls', () => {
  it('offers macOS, classic and system buttons on Linux, macOS and classic on Windows', () => {
    expect(selectableWindowControlStyles('linux')).toEqual(['mac', 'classic', 'system'])
    expect(selectableWindowControlStyles('win32')).toEqual(['classic', 'mac'])
    expect(selectableWindowControlStyles('darwin')).toEqual([])
  })

  it('defaults Linux to macOS-style buttons, Windows to its own right-hand buttons, and keeps native chrome on macOS', () => {
    expect(resolveWindowControlStyle({}, 'linux')).toBe('mac')
    expect(resolveWindowControlStyle(undefined, 'win32')).toBe('classic')
    expect(resolveWindowControlStyle({ windowControlStyle: 'mac' }, 'win32')).toBe('mac')
    expect(resolveWindowControlStyle({ windowControlStyle: 'classic' }, 'darwin')).toBeNull()
  })

  it('honors a stored choice only where the platform can draw it', () => {
    expect(resolveWindowControlStyle({ windowControlStyle: 'system' }, 'linux')).toBe('system')
    expect(resolveWindowControlStyle({ windowControlStyle: 'classic' }, 'win32')).toBe('classic')
    // A Linux profile opened on Windows has no system frame to fall back to.
    expect(resolveWindowControlStyle({ windowControlStyle: 'system' }, 'win32')).toBe('classic')
    // A profile written by a newer build can hold a value this build does not know.
    const unknown: ApimesWindowControlSettings = JSON.parse('{"windowControlStyle":"bogus"}')
    expect(resolveWindowControlStyle(unknown, 'linux')).toBe('mac')
  })

  it('round-trips through the launch argument and keeps upstream chrome without it', () => {
    for (const style of ['mac', 'classic', 'system'] as const) {
      expect(parseWindowControlsArgument(['--x', formatWindowControlsArgument(style)])).toBe(style)
    }
    expect(parseWindowControlsArgument(['--orca-window-material=blur'])).toBe('classic')
    expect(parseWindowControlsArgument(['--apimes-window-controls=bogus'])).toBe('classic')
  })
})
