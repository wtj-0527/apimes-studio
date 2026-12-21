/** Native has no DOM focus trap to outrun; the update simply runs. */
export function commitBeforeFocus(update: () => void): void {
  update()
}
