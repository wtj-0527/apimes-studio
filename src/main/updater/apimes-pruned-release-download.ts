// APIMes Studio: download.apimes.com keeps one desktop version per channel (publish-download-site.sh prune).
// A client that saw an offer before a newer build replaced it downloads files that are gone; the
// download fails with HTTP 404, and Retry Download would ask for the same dead URL again.

const NOT_FOUND_DOWNLOAD =
  /\bCannot download\b[\s\S]*https:\/\/download\.apimes\.com\/[\s\S]*\bstatus 404\b/

/** True when the update download failed because the release's files are no longer published. */
export function isPrunedReleaseDownload(message: string): boolean {
  return NOT_FOUND_DOWNLOAD.test(message)
}
