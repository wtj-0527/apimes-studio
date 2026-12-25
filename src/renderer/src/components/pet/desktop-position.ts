import type { Point } from '../../../../shared/pets/desktop-pet'
const positionKey = 'desktop-pet-position'
export function readPosition(storage: Pick<Storage, 'getItem'> = localStorage): Point | null {
  try {
    const point = JSON.parse(storage.getItem(positionKey) ?? 'null')
    return Number.isSafeInteger(point?.x) && Number.isSafeInteger(point?.y)
      ? {
          x: point.x,
          y: point.y,
          ...(point.side === 'left' || point.side === 'right' ? { side: point.side } : {})
        }
      : null
  } catch {
    return null
  }
}

export function savePosition(
  position: Point,
  storage: Pick<Storage, 'setItem'> = localStorage
): void {
  try {
    storage.setItem(positionKey, JSON.stringify(position))
  } catch {}
}
