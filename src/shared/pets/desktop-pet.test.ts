import { DEFAULT_EXPERIMENTAL_SETTINGS } from '../settings/default-experimental-settings'
import { describe, expect, it } from 'vitest'
import {
  acceptsPetInput,
  clampPet,
  desktopPetSupported,
  petDragged,
  petSurface,
  activePetSource
} from './desktop-pet'

describe('desktop pet', () => {
  it('selects a single surface and keeps unsupported Linux sessions in-window', () => {
    expect(petSurface(DEFAULT_EXPERIMENTAL_SETTINGS.desktopPet, true)).toBe('window')
    expect(petSurface(true, true)).toBe('desktop')
    expect(petSurface(true, desktopPetSupported('linux'))).toBe('window')
  })
  it('preserves negative display coordinates and recovers after unplug or scaling changes', () => {
    const saved = { x: -950, y: 530 }
    expect(clampPet(saved, 180, { x: -1440, y: 25, width: 1440, height: 850 })).toEqual(saved)
    expect(clampPet(saved, 180, { x: 0, y: 30, width: 1280, height: 650 })).toEqual({
      x: 0,
      y: 500
    })
    expect(clampPet({ x: 1750, y: -60 }, 360, { x: 0, y: 30, width: 1280, height: 650 })).toEqual({
      x: 920,
      y: 30
    })
  })
  it('separates pointer jitter from a diagonal drag', () => {
    expect(petDragged({ x: 4, y: 4 }, { x: 6, y: 7 })).toBe(false)
    expect(petDragged({ x: 4, y: 4 }, { x: 1, y: 0 })).toBe(true)
  })
  it('keeps one publisher through minimize and owner handoff, and none after close or quit', () => {
    const running = { locked: false, sleeping: false, quitting: false }
    const main = { state: { animation: 'idle', target: null }, minimized: false }
    const publishers = new Set([main])
    expect(activePetSource(publishers, running)).toBe(main)
    main.minimized = true
    expect(activePetSource(publishers, running)).toBe(main)
    const project = { state: { animation: 'running', target: null }, minimized: false }
    publishers.add(project)
    expect(activePetSource(publishers, running)).toBe(project)
    publishers.delete(project)
    expect(activePetSource(publishers, running)).toBe(main)
    for (const stop of [{ locked: true }, { sleeping: true }, { quitting: true }]) {
      expect(activePetSource(publishers, { ...running, ...stop })).toBeUndefined()
    }
    publishers.clear()
    expect(activePetSource(publishers, running)).toBeUndefined()
  })
  it('routes clicks to the longest waiting publisher until its reply arrives', () => {
    const running = { locked: false, sleeping: false, quitting: false }
    const newer = {
      state: { animation: 'waiting', target: { since: 42, worktreeId: 'folder', paneKey: 'b' } }
    }
    const older: { state: { animation: string; target: typeof newer.state.target | null } } = {
      state: { animation: 'waiting', target: { since: 20, worktreeId: 'remote', paneKey: 'a' } }
    }
    const sources = [newer, older]
    expect(activePetSource(sources, running)?.state.target?.paneKey).toBe('a')
    older.state = { animation: 'review', target: null }
    expect(activePetSource(sources, running)?.state.target?.paneKey).toBe('b')
    expect(activePetSource([older], running)?.state.target).toBeNull()
  })
  it('only accepts input from the live pet main frame', () => {
    const pet = {}
    expect(acceptsPetInput({}, pet, true)).toBe(false)
    expect(acceptsPetInput(pet, pet, false)).toBe(false)
    expect(acceptsPetInput(pet, pet, true)).toBe(true)
    expect(acceptsPetInput(undefined, undefined, true)).toBe(false)
  })
})
