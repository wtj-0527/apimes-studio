import { APIMES_FEEDBACK_REPO_URL } from '../../../../../shared/apimes/apimes-studio-downloads'
import type { ClientEnvironmentInfo } from '../../../../../shared/feedback/client-environment-info'

export function publicEnvironment({ appVersion, platform, osRelease }: ClientEnvironmentInfo) {
  const system =
    platform === 'darwin'
      ? 'Darwin'
      : platform === 'win32'
        ? 'Windows'
        : platform === 'linux'
          ? 'Linux'
          : platform
  return { version: appVersion, os: [system, osRelease].filter(Boolean).join(' ') }
}

export function publicIssue(
  template: string,
  feedback: string,
  { version, os }: ReturnType<typeof publicEnvironment>
) {
  const url = new URL(APIMES_FEEDBACK_REPO_URL.replace(/\/choose$/, ''))
  url.searchParams.set('template', `${template}.yml`)
  const empty = url.href
  if (version) {
    url.searchParams.set('version', version)
  }
  // The OS dropdown cannot represent release numbers.
  const description = os ? `${feedback}\n\nOS: ${os}` : feedback
  url.searchParams.set('description', description)
  if (url.href.length > 2000) {
    return {
      url: empty,
      clipboard: version ? `${description}\nAPIMes Studio: ${version}` : description
    }
  }
  return { url: url.href, clipboard: null }
}
