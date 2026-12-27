import { expect, it } from 'vitest'
import {
  attachmentDownload,
  attachmentKind,
  measureProgress,
  type DownloadState
} from './attachment-download'
import { FileShareCancelledError } from '../../platform/file-sharing/file-sharer-contract'

it('keeps phone viewers and directly downloads unsupported attachments', () => {
  expect(
    [
      'relay-download-test-100MB.bin',
      'app.APK',
      'a.zip',
      'a.png',
      'a.svg',
      'a.md',
      'a.csv',
      'a.pdf',
      'a.docx',
      'a.mp4',
      'a.mp3'
    ].map(attachmentKind)
  ).toEqual([
    'download',
    'download',
    'download',
    'image',
    'text',
    'text',
    'csv',
    'pdf',
    'office',
    'video',
    'audio'
  ])
})

it('measures recent throughput and never rounds incomplete transfers up to 100%', () => {
  expect(measureProgress({ bytes: 999, total: 1000 }, { bytes: 749, time: 1000 }, 1500)).toEqual({
    bytes: 999,
    total: 1000,
    percent: 99,
    speed: 500
  })
  expect(measureProgress({ bytes: 0, total: 0 }, { bytes: 0, time: 1 }, 1)).toMatchObject({
    percent: 0,
    speed: 0
  })
})

it('ignores late completion after cancel and allows a failed retry to restart', async () => {
  const states: DownloadState['status'][] = []
  let finish = () => {}
  let attempt = 0
  const job = attachmentDownload(
    {
      share: async () => {
        attempt++
        if (attempt === 1) {
          return await new Promise<void>((resolve) => {
            finish = resolve
          })
        }
        if (attempt === 2) {
          throw new Error('offline')
        }
      },
      progress: async () => undefined,
      cancel: () => {},
      saveVideo: async () => {},
      cancelVideoSave: () => {}
    },
    'app.apk',
    (state) => states.push(state.status)
  )
  const first = job.start()
  job.cancel()
  await job.start()
  finish()
  await first
  await job.start()
  expect(states).toEqual(['running', 'cancelled', 'running', 'failed', 'running', 'done'])
})

it('treats a save the user backed out of as cancelled, not failed, and can start again', async () => {
  const states: DownloadState['status'][] = []
  let attempt = 0
  const job = attachmentDownload(
    {
      share: async () => {
        if (++attempt === 1) {
          throw new FileShareCancelledError()
        }
      },
      progress: async () => undefined,
      cancel: () => {},
      saveVideo: async () => {},
      cancelVideoSave: () => {}
    },
    'a.csv',
    (state) => states.push(state.status)
  )
  await job.start()
  await job.start()
  expect(states).toEqual(['running', 'cancelled', 'running', 'done'])
})
