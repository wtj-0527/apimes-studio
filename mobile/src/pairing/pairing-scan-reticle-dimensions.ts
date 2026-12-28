const SCALE = 0.62
const MAX_SIZE = 360
const MIN_SIZE = 120
const FOOTER_GAP = 24

/** The guide in the camera's middle, or raised and shrunk to stay clear of a tall footer. */
export function reticleLayout(
  camera: { width: number; height: number },
  footerHeight: number
): { size: number; raisedBy: number } {
  const free = Math.max(0, camera.height - footerHeight - FOOTER_GAP)
  const wanted = Math.min(Math.round(Math.min(camera.width, camera.height) * SCALE), MAX_SIZE)
  const size = Math.min(wanted, Math.max(MIN_SIZE, free - FOOTER_GAP))
  const middle = camera.height / 2
  // Never raised past the top edge, even where the footer leaves too little room.
  const centre = Math.min(middle, Math.max(size / 2, free - size / 2))
  return { size, raisedBy: middle - centre }
}
