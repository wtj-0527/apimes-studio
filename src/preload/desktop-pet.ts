import { ipcRenderer } from 'electron'
import type { PetPicture, PetState } from '../shared/pets/desktop-pet'
import { buildSpriteAnimationCss } from '../shared/pets/sprite-animation-css'

type Motion = Pick<PetState, 'size' | 'animation' | 'reduced'>
window.addEventListener('DOMContentLoaded', () => {
  const frame = document.createElement('div')
  const style = document.createElement('style')
  document.body.append(style, frame)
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
    const css = buildSpriteAnimationCss({
      keyframesId: `desktop${track?.row ?? 0}`,
      frames: track?.frames ?? sprite?.columns ?? 1,
      fps: sprite?.fps ?? 1,
      frameWidth: width,
      scale,
      rowOffsetY,
      frameDurationsMs: track?.frameDurationsMs
    })
    style.textContent = css.keyframesCss
    Object.assign(frame.style, {
      width: `${width * scale}px`,
      height: `${height * scale}px`,
      backgroundSize: `${image.naturalWidth * scale}px ${image.naturalHeight * scale}px`,
      backgroundPosition: `0px ${rowOffsetY}px`,
      imageRendering: smooth ? 'auto' : 'pixelated',
      animation: sprite && !reduced ? css.animationCss : 'none'
    })
    send('painted')
  }
  image.onload = () => {
    frame.style.backgroundImage = `url("${image.src}")`
    loaded = true
    render()
  }
  ipcRenderer.on('pet:media', (_, value: PetPicture) => {
    picture = value
    loaded = false
    image.src = value.image
  })
  ipcRenderer.on('pet:motion', (_, value: Motion) => {
    motion = value
    render()
  })
  function test(e: PointerEvent): void {
    if (!loaded || pressed) {
      return
    }
    const rect = frame.getBoundingClientRect()
    const css = getComputedStyle(frame)
    const scale = rect.width / (picture?.sprite?.frameWidth ?? image.naturalWidth)
    const x = e.clientX - rect.left,
      y = e.clientY - rect.top
    const next =
      x >= 0 &&
      y >= 0 &&
      x < rect.width &&
      y < rect.height &&
      opaque(
        (x - Number.parseFloat(css.backgroundPositionX)) / scale,
        (y - Number.parseFloat(css.backgroundPositionY)) / scale
      )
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
      test(e)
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
