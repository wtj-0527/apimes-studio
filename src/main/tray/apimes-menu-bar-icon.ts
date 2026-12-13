// APIMes fork layer (docs/apimes/FORK.md): APIMes Studio's menu-bar item is the APIMes logo in colour,
// not a template glyph macOS tints (王总 12-11).
import type { NativeImage } from 'electron'
import { isApimesForkActive } from '../../shared/branding/apimes-fork-mode'
import { tintTrayTemplateForAttention, trayImageAtScale } from './tray-attention-icon'

export function macMenuBarIsTemplate(): boolean {
  return !isApimesForkActive()
}

/** The glyph an attention icon composites its dot onto: a template tinted for the menu bar's
 *  appearance, or the colour logo's own pixels at `scale`. */
export function macAttentionGlyph(
  base: NativeImage,
  useLightGlyph: boolean,
  scale?: number
): NativeImage {
  return macMenuBarIsTemplate()
    ? tintTrayTemplateForAttention(base, useLightGlyph, scale)
    : trayImageAtScale(base, scale)
}
