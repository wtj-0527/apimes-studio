import { toast } from 'sonner'
import { Input } from '@/components/ui/input'
import { resolveClientEnvironmentInfo } from '@/app-shell/platform/client-environment-info'
import { formatClientEnvironmentFooter } from '../../../../../shared/feedback/client-environment-info'
import { publicEnvironment, publicIssue } from './apimes-public-feedback'
import React, { useState } from 'react'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { ExternalLink, Send } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import {
  APIMES_TELEGRAM_URL,
  APIMES_X_URL
} from '../../../../../shared/apimes/apimes-studio-downloads'
import { openHelpLink } from '../chrome/help-link-open'

function XGlyph(): React.JSX.Element {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="size-3.5 fill-current">
      <path d="M18.901 1.153h3.68l-8.041 9.19L24 22.847h-7.406l-5.8-7.584-6.64 7.584H.474l8.6-9.83L0 1.153h7.594l5.243 6.932 6.064-6.932Zm-1.29 19.493h2.04L6.486 3.24H4.298l13.313 17.406Z" />
    </svg>
  )
}

function ApimesFeedbackChannels(): React.JSX.Element {
  const t = useTranslate()
  const channels = [
    { url: APIMES_X_URL, icon: <XGlyph />, label: t('apimes.feedback.followX', 'Follow on X') },
    {
      url: APIMES_TELEGRAM_URL,
      icon: <Send className="size-3.5" />,
      label: t('apimes.feedback.telegram', 'Telegram group')
    }
  ]
  return (
    <div className="space-y-2 rounded-md border border-border/70 bg-muted/30 p-3">
      <div className="text-xs font-medium text-foreground">
        {t('apimes.feedback.reachUs', 'Other ways to reach us')}
      </div>
      <div className="flex flex-wrap gap-2">
        {channels.map((channel) => (
          <Button
            key={channel.url}
            type="button"
            variant="outline"
            size="sm"
            className="h-8 text-xs"
            onClick={(event) => openHelpLink(channel.url, { event })}
          >
            {channel.icon}
            {channel.label}
            <ExternalLink className="size-3.5" />
          </Button>
        ))}
      </div>
    </div>
  )
}

export function FeedbackDestination({
  github,
  disabled,
  onChange
}: {
  github: boolean
  disabled: boolean
  onChange: (value: boolean) => void
}) {
  const t = useTranslate()
  return (
    <RadioGroup
      disabled={disabled}
      aria-label={t('auto.components.sidebar.SidebarFeedbackDialog.0eb643f07f', 'Send Feedback')}
      value={github ? 'github' : 'ticket'}
      onValueChange={(value) => onChange(value === 'github')}
    >
      {[
        [
          'ticket',
          t('apimes.feedback.tickets', 'Private ticket'),
          t(
            'apimes.feedback.privateHint',
            'Only you and the APIMes team can see it. Use it for billing, account issues or logs. Find replies in Tickets on apimes.com.'
          )
        ],
        [
          'github',
          t('apimes.feedback.publicGitHub', 'Public on GitHub'),
          t(
            'apimes.feedback.publicHint',
            'Visible to everyone. For feature ideas and public issues. Requires a GitHub account.'
          )
        ]
      ].map(([value, title, hint]) => (
        <label key={value} className="flex gap-2 text-xs">
          <RadioGroupItem value={value} />
          <span>
            <span className="block font-medium">{title}</span>
            <span className="text-muted-foreground">{hint}</span>
          </span>
        </label>
      ))}
    </RadioGroup>
  )
}

export function FeedbackTemplate({
  value,
  onChange
}: {
  value: string
  onChange: (value: string) => void
}) {
  const t = useTranslate()
  return (
    <RadioGroup
      layout="inline"
      aria-label={t('apimes.feedback.issueType', 'Issue type')}
      value={value}
      onValueChange={onChange}
    >
      <RadioGroupItem variant="pill" value="feature">
        {t('apimes.feedback.feature', 'Feature request')}
      </RadioGroupItem>
      <RadioGroupItem variant="pill" value="bug">
        {t('apimes.feedback.bug', 'Bug report')}
      </RadioGroupItem>
      <RadioGroupItem variant="pill" value="question">
        {t('apimes.feedback.question', 'Question')}
      </RadioGroupItem>
    </RadioGroup>
  )
}

export function useApimesFeedback(open: boolean, feedback: string) {
  const t = useTranslate()
  const [github, setGithub] = useState(false)
  const [template, setTemplate] = useState('feature')
  const [footer, setFooter] = useState('')
  const [environment, setEnvironment] = useState({ version: '', os: '' })
  const issue = github ? publicIssue(template, feedback, environment) : null
  React.useEffect(() => {
    if (!open) {
      return
    }
    let cancelled = false
    setGithub(false)
    void resolveClientEnvironmentInfo().then((info) => {
      if (cancelled) {
        return
      }
      setFooter(formatClientEnvironmentFooter(info))
      setEnvironment(publicEnvironment(info))
    })
    return () => {
      cancelled = true
    }
  }, [open])

  async function openIssue() {
    if (!issue) {
      return
    }
    if (issue.clipboard) {
      try {
        await window.api.ui.writeClipboardText(issue.clipboard)
        toast.success(t('settings.about.status.copied', 'Copied'))
      } catch {
        toast.error(t('browser.grabToast.copyFailed', "Couldn't copy"))
        return
      }
    }
    openHelpLink(issue.url, { destination: 'system', localSource: true })
  }
  return {
    openIssue,
    github,
    setGithub,
    template,
    setTemplate,
    footer,
    setFooter,
    environment,
    setEnvironment,
    issue
  }
}

export function FeedbackEnvironment({
  github,
  environment,
  setEnvironment,
  footer,
  setFooter
}: ReturnType<typeof useApimesFeedback>) {
  const t = useTranslate()
  return github ? (
    <div className="flex gap-2">
      {(['version', 'os'] as const).map((key) => (
        <label className="min-w-0 flex-1 text-xs" key={key}>
          {key === 'version'
            ? t('apimes.feedback.appVersion', 'App version')
            : t('apimes.feedback.osVersion', 'OS version')}
          <Input
            value={environment[key]}
            onChange={(event) => setEnvironment({ ...environment, [key]: event.target.value })}
          />
        </label>
      ))}
    </div>
  ) : (
    <textarea
      aria-label={t('apimes.feedback.privateEnvironment', 'Private environment details')}
      rows={4}
      className="rounded-md border border-border bg-muted/30 p-2 text-xs text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
      value={footer}
      onChange={(event) => setFooter(event.target.value)}
    />
  )
}

export function FeedbackNotice({ github, issue }: ReturnType<typeof useApimesFeedback>) {
  const t = useTranslate()
  return (
    <>
      <ApimesFeedbackChannels />
      <div role="status" id="feedback-notice" className="text-xs text-muted-foreground">
        {github ? (
          <>
            <p className="font-medium text-foreground">
              {t(
                'apimes.feedback.warning',
                'This will be public. Remove sensitive details before opening GitHub. Copy screenshots here and add them again on GitHub.'
              )}
            </p>
            {issue?.clipboard && (
              <p>
                {t(
                  'apimes.feedback.longText',
                  'Too long for a link. We’ll copy the full text for you to paste on GitHub.'
                )}
              </p>
            )}
          </>
        ) : (
          t(
            'apimes.feedback.accountNote',
            'Signed out? We’ll copy your feedback and open the ticket page.'
          )
        )}
      </div>
    </>
  )
}
