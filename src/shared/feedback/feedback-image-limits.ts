/** Share renderer attachment limits with main’s IPC guard to prevent drift causing silent 413 failures. */

// APIMes fork layer: feedback becomes an APIMes support ticket (cloud.apimes.com/v1/app/feedback), so the
// limits are the ticket's (backend service.SupportTicketAttachmentMaxCount / MaxSize): 3 images,
// 10 MB each, PNG / JPEG / WebP / GIF, the same as the web ticket form says.
export const MAX_FEEDBACK_IMAGE_COUNT = 3

// Every image may use its full 10 MB; a body the edge still refuses (413) falls back to text-only in
// src/main/ipc/feedback/feedback.ts.
export const MAX_FEEDBACK_IMAGE_TOTAL_BYTES = 30 * 1024 * 1024

// Per-image limit, separate from the total so an oversized file is named.
export const MAX_FEEDBACK_IMAGE_BYTES = 10 * 1024 * 1024

// 413 uniquely identifies host body-size rejection; other attachment failures include filter 403 or unsupported 415.
export const FEEDBACK_PAYLOAD_TOO_LARGE_STATUS = 413
