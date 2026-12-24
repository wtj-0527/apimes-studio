import type { MobileBotAvatarSource } from '../../bots/host-bot-row-facts'

export type HomeBotGroupFace = { id: string; name: string; avatar: MobileBotAvatarSource }

export function sameAvatarSource(a: MobileBotAvatarSource, b: MobileBotAvatarSource): boolean {
  if (a === b) {
    return true
  }
  if (a.kind !== b.kind) {
    return false
  }
  switch (a.kind) {
    case 'mascot':
      return b.kind === 'mascot' && a.id === b.id && a.color === b.color && a.outfit === b.outfit
    case 'image':
      return b.kind === 'image' && a.uri === b.uri
    case 'upload':
      return (
        b.kind === 'upload' &&
        a.hostKey === b.hostKey &&
        a.botId === b.botId &&
        a.avatar === b.avatar &&
        a.text === b.text
      )
    case 'text':
      return b.kind === 'text' && a.text === b.text
  }
}

export function sameGroupFaces(
  a: readonly HomeBotGroupFace[],
  b: readonly HomeBotGroupFace[]
): boolean {
  if (a === b) {
    return true
  }
  if (a.length !== b.length) {
    return false
  }
  for (let i = 0; i < a.length; i += 1) {
    const left = a[i]!
    const right = b[i]!
    if (
      left.id !== right.id ||
      left.name !== right.name ||
      !sameAvatarSource(left.avatar, right.avatar)
    ) {
      return false
    }
  }
  return true
}
