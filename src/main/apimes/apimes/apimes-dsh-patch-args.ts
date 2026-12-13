// APIMes fork layer (docs/apimes/FORK.md): the `--patch` argument DSH chats launch with while APIMes's
// overlay is written (apimes-dsh-overlay.ts). Kept apart so DSH's launch spec imports no APIMes code.
let overlayPath: string | null = null

/** The chat launch's extra arguments: the overlay, once written for the signed-in key. */
export function apimesDshPatchArgs(): string[] {
  return overlayPath ? ['--patch', overlayPath] : []
}

export function setApimesDshOverlayPath(path: string | null): void {
  overlayPath = path
}
