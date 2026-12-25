import type { ChatData, Reply, Side } from './pet-chat'
import type { CustomPet } from './pet-types'

export type Point = { x: number; y: number; side?: Side }
export type PetPicture = { image: string; sprite: CustomPet['sprite'] | null; smooth: boolean }
export type PetState = {
  size: number
  chat?: ChatData
  animation: string
  reduced: boolean
  target: { worktreeId: string; paneKey: string; since: number } | null
  labels: {
    chat: string
    choose: string
    upload: string
    bundle: string
    back: string
    hide: string
    settings: string
    size: string
  }
  models: string[]
  position: Point | null
}
export type PetCommand =
  | 'upload'
  | 'bundle'
  | 'back'
  | 'hide'
  | 'settings'
  | 'hover'
  | 'idle'
  | 'left'
  | 'right'
  | 'drag'
  | { watch: string | undefined }
  | { chatEnabled: boolean }
  | { reply: Reply; worktreeId: string; id: string }
  | { position: Point }
  | { model: number }
  | { size: number }
export function clampPet(
  point: Point,
  size: number,
  area: Point & { width: number; height: number }
): Point {
  return {
    x: Math.max(area.x, Math.min(point.x, area.x + area.width - size)),
    y: Math.max(area.y, Math.min(point.y, area.y + area.height - size))
  }
}
export function petDragged(start: Point, current: Point): boolean {
  return Math.hypot(current.x - start.x, current.y - start.y) >= 5
}
export function desktopPetSupported(platform: string): boolean {
  // Electron has no portable compositor, stacking and pointer forwarding probe on Linux.
  return platform === 'darwin' || platform === 'win32'
}
export function acceptsPetInput(sender: unknown, pet: unknown, top: boolean): boolean {
  return !!pet && sender === pet && top
}

type RuntimeState = {
  locked: boolean
  sleeping: boolean
  quitting: boolean
}
export function activePetSource<T extends { state: Pick<PetState, 'target' | 'animation'> }>(
  sources: Iterable<T>,
  runtime: RuntimeState
): T | undefined {
  if (runtime.locked || runtime.sleeping || runtime.quitting) {
    return undefined
  }
  let active: T | undefined
  for (const candidate of sources) {
    const target = candidate.state.target
    if (
      !active ||
      (target && (!active.state.target || target.since < active.state.target.since)) ||
      (!active.state.target &&
        active.state.animation === 'idle' &&
        candidate.state.animation !== 'idle')
    ) {
      active = candidate
    }
  }
  return active
}
export function petSurface(enabled: boolean, supported: boolean): 'window' | 'desktop' {
  return enabled && supported ? 'desktop' : 'window'
}
