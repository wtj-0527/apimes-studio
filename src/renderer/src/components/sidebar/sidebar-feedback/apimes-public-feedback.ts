import { APIMES_FEEDBACK_REPO_URL } from '../../../../../shared/apimes/apimes-studio-downloads'

export function publicIssue(template: string, { version, os }: { version: string; os: string }) {
  const url = new URL(APIMES_FEEDBACK_REPO_URL.replace(/\/choose$/, ''))
  url.searchParams.set('template', `${template}.yml`)
  if (version) {
    url.searchParams.set('version', version)
  }
  if (os) {
    url.searchParams.set('os-version', os)
  }
  return url.href
}
