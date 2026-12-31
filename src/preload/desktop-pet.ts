import { ipcRenderer } from 'electron'
import type { PetPicture, PetState } from '../shared/pets/desktop-pet'
import {
  buildSpriteAnimationCss,
  OFFLOADABLE_IMAGE_BACKGROUND
} from '../shared/pets/sprite-animation-css'

type Motion = Pick<PetState, 'size' | 'animation' | 'reduced'> & {
  side?: 'left' | 'right'
  hidden: boolean
  unread: boolean
  color?: string
}
window.addEventListener('DOMContentLoaded', () => {
  const frame = document.createElement('div')
  const strip = document.createElement('div')
  const style = document.createElement('style')
  const dot = document.createElement('div')
  frame.append(strip)
  frame.style.overflow = 'hidden'
  document.body.append(style, frame, dot)
  document.body.style.overflow = 'hidden'
  const image = new Image()
  const mask = document.createElement('canvas')
  mask.width = mask.height = 1
  const ctx = mask.getContext('2d', { willReadFrequently: true })!
  function opaque(x: number, y: number): boolean {
    ctx.clearRect(0, 0, 1, 1)
    ctx.drawImage(image, Math.floor(x), Math.floor(y), 1, 1, 0, 0, 1, 1)
    return ctx.getImageData(0, 0, 1, 1).data[3] > 12
  }
  let picture: PetPicture | undefined
  let motion: Motion | undefined
  let loaded = false
  let hit = false
  let pressed = false
  function send(action: string): void {
    ipcRenderer.send('pet:input', action)
  }
  function render(): void {
    if (!picture || !motion || !loaded) {
      return
    }
    const { hidden, side, color, unread } = motion
    const offset = hidden
      ? (side === 'left' ? -1 : 1) * motion.size * (picture.sprite ? 0.6 : 2 / 3)
      : 0
    frame.style.translate = `${offset}px`
    frame.style.transition = motion.reduced ? 'none' : 'translate 180ms ease-out'
    const diameter = Math.max(6, Math.round(motion.size / 14))
    Object.assign(dot.style, {
      position: 'absolute',
      width: `${diameter}px`,
      height: `${diameter}px`,
      borderRadius: '50%',
      backgroundColor: color,
      display: unread ? 'block' : 'none',
      top: '15%',
      left: `${(hidden ? (side === 'left' ? 0.23 : 0.77) : 0.81) * motion.size}px`
    })
    const { sprite, smooth } = picture
    const { size, animation, reduced } = motion
    const width = sprite?.frameWidth ?? image.naturalWidth
    const height = sprite?.frameHeight ?? image.naturalHeight
    const scale = Math.min(size / width, size / height)
    const track =
      sprite?.animations?.[animation] ??
      sprite?.animations?.[sprite.defaultAnimation ?? ''] ??
      Object.values(sprite?.animations ?? {})[0]
    const rowOffsetY = -(track?.row ?? 0) * height * scale
    const frames = Math.max(1, track?.frames ?? sprite?.columns ?? 1)
    const css = buildSpriteAnimationCss({
      keyframesId: `desktop${track?.row ?? 0}`,
      frames,
      fps: sprite?.fps ?? 1,
      frameWidth: width,
      scale,
      frameDurationsMs: track?.frameDurationsMs,
      animate: true
    })
    style.textContent = css.keyframesCss
    Object.assign(frame.style, { width: `${width * scale}px`, height: `${height * scale}px` })
    Object.assign(strip.style, {
      width: `${frames * width * scale}px`,
      height: `${height * scale}px`,
      backgroundRepeat: 'no-repeat',
      backgroundSize: `${image.naturalWidth * scale}px ${image.naturalHeight * scale}px`,
      backgroundPosition: `0px ${rowOffsetY}px`,
      imageRendering: smooth ? 'auto' : 'pixelated',
      animation: sprite && !reduced && frames > 1 ? css.animationCss : 'none'
    })
    send('painted')
  }
  image.onload = () => {
    strip.style.backgroundImage = `url("${image.src}"), ${OFFLOADABLE_IMAGE_BACKGROUND}`
    loaded = true
    render()
  }
  ipcRenderer.on('pet:media', (_, value: PetPicture) => {
    picture = value
    loaded = false
    image.src = value.image
  })
  ipcRenderer.on('pet:motion', (_, value: Motion) => {
    if (
      motion &&
      value.size === motion.size &&
      value.animation === motion.animation &&
      value.reduced === motion.reduced &&
      value.hidden === motion.hidden &&
      value.side === motion.side &&
      value.unread === motion.unread &&
      value.color === motion.color
    ) {
      return
    }
    motion = value
    render()
  })
  function test(e: PointerEvent): void {
    if (!loaded || pressed) {
      return
    }
    const rect = frame.getBoundingClientRect()
    const stripLeft = strip.getBoundingClientRect().left
    const rowOffsetY = Number.parseFloat(getComputedStyle(strip).backgroundPositionY)
    const scale = rect.width / (picture?.sprite?.frameWidth ?? image.naturalWidth)
    const x = e.clientX - rect.left,
      y = e.clientY - rect.top
    const next =
      (!!motion?.side &&
        (!motion.hidden ||
          (motion.side === 'left'
            ? e.clientX < motion.size * 0.4
            : e.clientX > motion.size * 0.6))) ||
      e.target === dot ||
      (x >= 0 &&
        y >= 0 &&
        x < rect.width &&
        y < rect.height &&
        opaque((e.clientX - stripLeft) / scale, (y - rowOffsetY) / scale))
    if (hit !== next) {
      hit = next
      send(hit ? 'hover' : 'idle')
    }
  }
  window.addEventListener('pointermove', (e) => {
    if (pressed) {
      send('move')
    } else {
      test(e)
    }
  })
  document.addEventListener('pointerleave', () => {
    if (!pressed && hit) {
      hit = false
      send('idle')
    }
  })
  window.addEventListener('pointerdown', (e) => {
    test(e)
    if (!hit) {
      return
    }
    if (e.button === 2) {
      send('menu')
      return
    }
    if (e.button !== 0) {
      return
    }
    frame.setPointerCapture(e.pointerId)
    pressed = true
    send('down')
  })
  window.addEventListener('pointerup', (e) => {
    if (pressed) {
      pressed = false
      send('up')
      hit = false
      test(e)
      if (!hit) {
        send('idle')
      }
    }
  })
  frame.addEventListener('lostpointercapture', () => {
    if (pressed) {
      pressed = false
      send('cancel')
    }
  })
  send('ready')
})
