// APIMes fork layer: paired phones show when they paired to the second (2026/12/10 21:07:33), so
// several phones paired the same day can be told apart.
export function formatPairedAt(pairedAt: number, locale: string | undefined): string {
  return new Date(pairedAt).toLocaleString(locale, {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23'
  })
}
