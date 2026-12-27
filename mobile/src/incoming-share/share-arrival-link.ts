/** The link the iOS share extension opens once a share is saved; IncomingShareRouter reads the inbox for it. */
export const isShareArrivalLink = (url: string): boolean =>
  /^(?:apimes-studio:)?\/*incoming-share\/?$/i.test(url)
