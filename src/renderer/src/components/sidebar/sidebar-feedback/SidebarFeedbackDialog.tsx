import { ExternalLink } from 'lucide-react'
import { cn } from '@/lib/class-names'
import { useFieldError, useSubmitAttempt } from '@/components/ui/field-error'
import React, { useRef, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { useMountedRef } from '@/hooks/useMountedRef'
import { useAppStore } from '@/store/index'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import type { GitHubViewer } from '../../../../../shared/github/pull-requests/pull-request-types'
import { useTranslate } from '@/i18n/use-translate'
import {
  extractImageFilesFromDataTransfer,
  hasAttachableFeedbackImage
} from '@/components/sidebar/sidebar-feedback/feedback-image-attachments'
import { stripClientEnvironmentFooter } from '../../../../../shared/feedback/client-environment-info'
import { FEEDBACK_PAYLOAD_TOO_LARGE_STATUS } from '../../../../../shared/feedback/feedback-image-limits'
import { clipboardEventHasRealText } from '@/lib/clipboard/clipboard-real-text'
import { SidebarFeedbackImageAttachments } from './SidebarFeedbackImageAttachments'
import { useSidebarFeedbackEnvironmentPrefill } from './use-sidebar-feedback-environment-prefill'
import { useSidebarFeedbackImages } from './use-sidebar-feedback-images'
import { FeedbackUpdatePromptDialog } from './FeedbackUpdatePromptDialog'
import {
  getKnownNewerUpdate,
  saveFeedbackTextForRestart,
  takeFeedbackTextSavedForRestart,
  useRestoreFeedbackTextAfterUpdate
} from './feedback-update-prompt'
import { runWithFinally } from '@/lib/run-with-finally'
import { isApimesForkActive } from '../../../../../shared/branding/apimes-fork-mode'
import { APIMES_FEEDBACK_SIGN_IN_REQUIRED_STATUS } from '../../../../../shared/apimes/apimes-feedback-status'
import {
  FeedbackDestination,
  FeedbackTemplate,
  FeedbackEnvironment,
  FeedbackNotice,
  useApimesFeedback
} from './apimes-feedback-parts'
import { FeedbackContactLinks } from './feedback-contact-links'
import { appStoreActions } from '@/store/actions'

type SidebarFeedbackDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
}

export function SidebarFeedbackDialog({
  open,
  onOpenChange
}: SidebarFeedbackDialogProps): React.JSX.Element {
  const t = useTranslate()
  // Store drafts survive sidebar collapse, which unmounts this dialog.
  const feedback = useAppStoreKey('feedbackDraft', (s) => s.feedback)
  const [attempted, setAttempted] = useSubmitAttempt(open)
  const userText = stripClientEnvironmentFooter(feedback).trim()
  const feedbackError = useFieldError(attempted && !userText)
  const submitAnonymously = useAppStoreKey('feedbackDraft', (s) => s.submitAnonymously)
  const { setFeedbackDraft, clearFeedbackDraft } = appStoreActions
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [updatePromptOpen, setUpdatePromptOpen] = useState(false)
  const [viewer, setViewer] = useState<GitHubViewer | null>(null)
  const [isViewerLoading, setIsViewerLoading] = useState(false)
  const apimes = isApimesForkActive()
  const draft = useApimesFeedback(apimes && open)
  const { github, setGithub, template, setTemplate, footer } = draft
  const mountedRef = useMountedRef()
  const feedbackTextareaRef = useRef<HTMLTextAreaElement>(null)
  const {
    images,
    pendingImageReadCount,
    isDragActive,
    contentRef,
    dragHandlers,
    handleAddFiles,
    handleRemoveImage,
    clearImages,
    hasPendingImageReads,
    getReservedImageCapacity
  } = useSidebarFeedbackImages({ open: open && !github, isSubmitting, mountedRef })

  // Read committed text at call time so late prefill cannot overwrite typing.
  const setFeedback = React.useCallback(
    (updater: (current: string) => string) => {
      setFeedbackDraft({ feedback: updater(useAppStore.getState().feedbackDraft.feedback) })
    },
    [setFeedbackDraft]
  )

  useRestoreFeedbackTextAfterUpdate(open)

  useSidebarFeedbackEnvironmentPrefill({
    open: open && !apimes,
    feedback,
    setFeedback,
    textareaRef: feedbackTextareaRef,
    mountedRef
  })

  React.useEffect(() => {
    if (!open || apimes) {
      return
    }

    let cancelled = false
    setIsViewerLoading(true)
    void window.api.gh
      .viewer()
      .then((nextViewer) => {
        if (!cancelled) {
          setViewer(nextViewer)
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setViewer(null)
          console.error('Failed to load GitHub viewer:', err)
        }
      })
      .finally(() => {
        if (!cancelled) {
          setIsViewerLoading(false)
        }
      })

    return () => {
      cancelled = true
    }
  }, [open, apimes])

  const handleSubmit = async (options?: { skipUpdatePrompt?: boolean }): Promise<void> => {
    if (github) {
      if ((await draft.openIssue()) && mountedRef.current) {
        onOpenChange(false)
      }
      return
    }
    setUpdatePromptOpen(false)
    takeFeedbackTextSavedForRestart()
    if (isSubmitting || hasPendingImageReads()) {
      return
    }
    const trimmed = apimes
      ? [feedback.trim(), footer.trim()].filter(Boolean).join('\n\n')
      : feedback.trim()
    if (!trimmed || !userText) {
      setAttempted(true)
      feedbackTextareaRef.current?.focus()
      return
    }
    // Reuse the updater's last result; never block sending on a fresh network check.
    if (!options?.skipUpdatePrompt && getKnownNewerUpdate(useAppStore.getState().updateStatus)) {
      // Saved while asking: an automatic update can restart before the user answers.
      saveFeedbackTextForRestart(userText)
      setUpdatePromptOpen(true)
      return
    }

    setIsSubmitting(true)
    const reportSubmitError = (err: unknown): void => {
      if (mountedRef.current) {
        toast.error(
          t(
            'auto.components.sidebar.SidebarFeedbackDialog.60b721e857',
            'Failed to submit feedback. Please try again.'
          )
        )
      }
      console.error('Failed to submit feedback:', err)
    }
    await runWithFinally(
      async () => {
        try {
          const identity = submitAnonymously ? null : viewer
          // Main-process IPC avoids packaged file-renderer CORS restrictions during submission.
          const result = await window.api.feedback.submit({
            feedback: trimmed,
            submitAnonymously,
            githubLogin: identity?.login ?? null,
            githubEmail: identity?.email ?? null,
            images: images.map((image) => ({ contentType: image.contentType, data: image.data }))
          })
          if (!result.ok) {
            // APIMes: signed out, main copied the feedback and opened the APIMes ticket page.
            if (isApimesForkActive() && result.status === APIMES_FEEDBACK_SIGN_IN_REQUIRED_STATUS) {
              toast.info(
                t(
                  'apimes.feedback.signInRequired',
                  'Sign in to APIMes to send feedback from the app. Your feedback was copied and the ticket page opened; paste it there.'
                )
              )
              return
            }
            reportSubmitError(new Error(`Feedback request failed: ${result.error}`))
            return
          }
          // Clear delivered text even after unmount, but preserve newer drafts; strip regenerated environment footers before comparing.
          if (
            stripClientEnvironmentFooter(useAppStore.getState().feedbackDraft.feedback).trim() ===
            userText
          ) {
            clearFeedbackDraft()
          }
          if (mountedRef.current) {
            // The dialog closes after delivery; report lost screenshots without implying they remain recoverable here.
            if (result.imagesFailure) {
              toast.warning(
                // Only 413 proves the size limit; other attachment refusals need different explanations.
                result.imagesFailure.status === FEEDBACK_PAYLOAD_TOO_LARGE_STATUS
                  ? t(
                      'auto.components.sidebar.SidebarFeedbackDialog.imagesRejected',
                      'Feedback sent. Your screenshots were too large to upload and were not included.'
                    )
                  : t(
                      'auto.components.sidebar.SidebarFeedbackDialog.imagesNotIncluded',
                      'Feedback sent. Your screenshots could not be uploaded and were not included.'
                    )
              )
            } else if (result.imagesDelivered === false) {
              toast.warning(
                t(
                  'auto.components.sidebar.SidebarFeedbackDialog.imagesNotDelivered',
                  'Feedback sent, but image delivery could not be confirmed.'
                )
              )
            } else {
              toast.success(
                t(
                  'auto.components.sidebar.SidebarFeedbackDialog.7a46c228b8',
                  'Thanks for the feedback.'
                )
              )
            }
            clearImages()
            onOpenChange(false)
          }
        } catch (err) {
          reportSubmitError(err)
        }
      },
      () => {
        if (mountedRef.current) {
          setIsSubmitting(false)
        }
      }
    )
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        ref={contentRef}
        className="max-h-[calc(100vh-3rem)] overflow-y-auto scrollbar-sleek sm:max-w-lg"
        onOpenAutoFocus={(event) => {
          if (github) {
            return
          }
          event.preventDefault()
          feedbackTextareaRef.current?.focus()
        }}
        // Handle image paste across the dialog even without a textarea caret.
        onPaste={(event) => {
          if (github) {
            return
          }
          const pasted = extractImageFilesFromDataTransfer(event.clipboardData)
          if (
            pasted.length === 0 ||
            (event.target === feedbackTextareaRef.current && clipboardEventHasRealText(event))
          ) {
            return
          }
          // Consume only attachable image pastes; rejection toasts must not cost co-pasted text.
          const reserved = getReservedImageCapacity()
          if (hasAttachableFeedbackImage(pasted, reserved.count, reserved.bytes)) {
            event.preventDefault()
          }
          handleAddFiles(pasted)
        }}
        // Nested drag events need depth tracking so highlights persist until the pointer leaves the dialog.
        {...(github ? {} : dragHandlers)}
      >
        <DialogHeader>
          <DialogTitle className="text-sm">
            {t('auto.components.sidebar.SidebarFeedbackDialog.0eb643f07f', 'Send Feedback')}
          </DialogTitle>
          <DialogDescription className="text-xs">
            {t(
              'auto.components.sidebar.SidebarFeedbackDialog.a828fa4aee',
              "Share what's working, what's broken, or what Orca should do next."
            )}
          </DialogDescription>
        </DialogHeader>

        {isApimesForkActive() ? (
          <FeedbackDestination github={github} disabled={isSubmitting} onChange={setGithub} />
        ) : (
          <FeedbackContactLinks />
        )}

        {github ? (
          <>
            <FeedbackTemplate value={template} onChange={setTemplate} />
            <FeedbackEnvironment {...draft} />
          </>
        ) : (
          <>
            <textarea
              aria-label={t(
                'auto.components.sidebar.SidebarFeedbackDialog.0eb643f07f',
                'Send Feedback'
              )}
              ref={feedbackTextareaRef}
              {...feedbackError.props}
              value={feedback}
              onChange={(event) => setFeedbackDraft({ feedback: event.target.value })}
              placeholder={t(
                'auto.components.sidebar.SidebarFeedbackDialog.d46ddd66fc',
                'What could we improve?'
              )}
              rows={apimes ? 4 : 7}
              className="aria-invalid:border-destructive aria-invalid:ring-destructive/20 min-h-32 w-full rounded-md border border-border bg-background px-3 py-2 text-sm outline-none ring-offset-background placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
            />

            {apimes && <FeedbackEnvironment {...draft} />}
            {feedbackError.hint}
            <SidebarFeedbackImageAttachments
              images={images}
              pendingCount={pendingImageReadCount}
              disabled={isSubmitting}
              isDragActive={isDragActive}
              onAddFiles={handleAddFiles}
              onRemove={handleRemoveImage}
            />
          </>
        )}

        {isApimesForkActive() ? (
          <FeedbackNotice {...draft} />
        ) : (
          <div className="min-h-9 rounded-md border border-border/70 bg-muted/30 px-3 py-2">
            {viewer ? (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                <span>
                  {t('auto.components.sidebar.SidebarFeedbackDialog.c9e5ea0791', 'GitHub:')}{' '}
                  <span className="font-mono text-foreground">
                    {viewer.login}
                    {viewer.email ? ` (${viewer.email})` : ''}
                  </span>
                </span>
                <label className="flex cursor-pointer items-center gap-2 text-foreground">
                  <input
                    type="checkbox"
                    checked={submitAnonymously}
                    onChange={(event) =>
                      setFeedbackDraft({ submitAnonymously: event.target.checked })
                    }
                    className={cn(
                      'size-3.5 rounded border border-border bg-background align-middle',
                      'accent-foreground'
                    )}
                  />
                  {t(
                    'auto.components.sidebar.SidebarFeedbackDialog.5b120b9634',
                    'Submit anonymously'
                  )}
                </label>
              </div>
            ) : isViewerLoading ? (
              <div className="text-xs text-muted-foreground">
                {t(
                  'auto.components.sidebar.SidebarFeedbackDialog.d20439c560',
                  'Checking GitHub identity…'
                )}
              </div>
            ) : (
              <div className="text-xs text-muted-foreground">
                {t(
                  'auto.components.sidebar.SidebarFeedbackDialog.8de03e23c5',
                  'Submit with your typed feedback only, or connect `gh` to include GitHub identity.'
                )}
              </div>
            )}
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={isSubmitting}>
            {t('auto.components.sidebar.SidebarFeedbackDialog.8bf619e4cf', 'Cancel')}
          </Button>
          <Button
            aria-describedby={apimes ? 'feedback-notice' : undefined}
            onClick={() => void handleSubmit()}
            disabled={!github && (isSubmitting || pendingImageReadCount > 0)}
          >
            {github && <ExternalLink />}
            {isSubmitting
              ? t('auto.components.sidebar.SidebarFeedbackDialog.69969ba364', 'Sending…')
              : github
                ? t('apimes.feedback.submitPublic', 'Fill out on GitHub')
                : apimes
                  ? t('apimes.feedback.submitTicket', 'Submit ticket')
                  : t('auto.components.sidebar.SidebarFeedbackDialog.f2e42e1307', 'Send')}
          </Button>
        </DialogFooter>
      </DialogContent>
      {updatePromptOpen ? (
        <FeedbackUpdatePromptDialog
          hasImages={images.length > 0}
          onSendAnyway={() => void handleSubmit({ skipUpdatePrompt: true })}
          onClose={() => setUpdatePromptOpen(false)}
        />
      ) : null}
    </Dialog>
  )
}
