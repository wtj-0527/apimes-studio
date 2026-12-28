import * as z from 'zod'
import { appKey } from '../storage/app-storage-names'

/** Reachable by desktop-served pages (page-storage-keys.ts), so a page's own failure reaches the phone's report. */
export const DOCUMENT_OPEN_FAULTS_KEY = appKey('documentOpenFaults:v1')

const token = z.string().regex(/^[A-Za-z][\w-]{0,59}$/)
const route = z.enum(['lan', 'tailscale', 'relay', 'p2p'])

/** What the phone app adds to its refusal code; names and codes only, never message text. */
export const phoneOpenFaultSchema = z.object({
  step: z.enum(['prepare', 'read', 'write', 'launch']),
  cause: token.optional().catch(undefined),
  route: route.optional().catch(undefined)
})
export type PhoneOpenFault = z.infer<typeof phoneOpenFaultSchema>

export const installedAppLabelSchema = z.string().regex(/^\d+\.\d+\.\d+ \(\d{1,10}\)$/)

export const documentOpenFaultSchema = phoneOpenFaultSchema.extend({
  at: z.number().int().nonnegative(),
  code: token,
  // `page`, `request` and `bridge` failed before the phone began; `app` is a phone app that named no step.
  step: z.enum(['page', 'request', 'bridge', 'app', ...phoneOpenFaultSchema.shape.step.options]),
  /** Null from phone apps that do not say. */
  app: installedAppLabelSchema.nullable().catch(null),
  desktop: z
    .string()
    .regex(/^\d+\.\d+\.\d+[\w.+-]{0,40}$/)
    .nullable()
    .catch(null),
  page: z
    .string()
    .regex(/^[\w-]{1,12}$/)
    .nullable()
    .catch(null)
})
export type DocumentOpenFault = z.infer<typeof documentOpenFaultSchema>

/** Null when a field holds anything but a code, so no file name or path can be shown or copied. */
export function readDocumentOpenFault(value: unknown): DocumentOpenFault | null {
  return documentOpenFaultSchema.safeParse(value).data ?? null
}
