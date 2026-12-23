import { openSystemHttpLinkReportingOutcome } from '@/lib/browser/navigation/http-link-routing'
import { resolveClientEnvironmentInfo } from '@/app-shell/platform/client-environment-info'
import { formatClientEnvironmentFooter } from '../../../../../shared/feedback/client-environment-info'
import { publicIssue } from './apimes-public-feedback'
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
          'github',
          t('apimes.feedback.publicGitHub', 'Public on GitHub'),
          t(
            'apimes.feedback.publicHint',
            'Visible to everyone. For feature ideas and public issues. Requires a GitHub account.'
          )
        ],
        [
          'ticket',
          t('apimes.feedback.tickets', 'Private ticket'),
          t(
            'apimes.feedback.privateHint',
            'Only you and the APIMes team can see it. Use it for billing, account issues or logs. Find replies in Tickets on apimes.com.'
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

async function loadEnvironment() {
  const [info, system] = await Promise.all([
    resolveClientEnvironmentInfo(),
    Promise.resolve()
      .then(() => window.api.feedback.systemVersion())
      .catch(() => null)
  ])
  const fallback =
    info.platform === 'darwin'
      ? 'macOS'
      : info.platform === 'win32'
        ? 'Windows'
        : info.platform === 'linux'
          ? 'Linux'
          : ''
  return {
    footer: formatClientEnvironmentFooter(info),
    environment: {
      version: info.appVersion === 'unknown' ? '' : info.appVersion,
      os: system || fallback
    }
  }
}

export function useApimesFeedback(open: boolean) {
  const [ticket, setTicket] = useState(false)
  const github = open && !ticket
  const [template, setTemplate] = useState('feature')
  const [footer, setFooter] = useState('')
  const [environment, setEnvironment] = useState({ version: '', os: '' })
  const pending = React.useRef<ReturnType<typeof loadEnvironment> | null>(null)
  React.useEffect(() => {
    if (!open) {
      setTicket(false)
      return
    }
    const request = loadEnvironment()
    pending.current = request
    void request.then((data) => {
      if (pending.current === request) {
        setFooter(data.footer)
        setEnvironment(data.environment)
      }
    })
    return () => {
      pending.current = null
    }
  }, [open])
  async function openIssue() {
    const data = await (pending.current ?? loadEnvironment())
    return openSystemHttpLinkReportingOutcome(publicIssue(template, data.environment))
  }
  return {
    openIssue,
    github,
    setGithub: (value: boolean) => setTicket(!value),
    template,
    setTemplate,
    footer,
    setFooter,
    environment
  }
}

export function FeedbackEnvironment({
  github,
  environment,
  footer,
  setFooter
}: ReturnType<typeof useApimesFeedback>) {
  const t = useTranslate()
  return github ? (
    <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
      {t(
        'apimes.feedback.autoInclude',
        'Automatically included: APIMes Studio {{version}} · {{os}}',
        { version: environment.version || '—', os: environment.os || '—' }
      )}
    </p>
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

export function FeedbackNotice({ github }: ReturnType<typeof useApimesFeedback>) {
  const t = useTranslate()
  return (
    <>
      {!github && <ApimesFeedbackChannels />}
      <div role="status" id="feedback-notice" className="text-xs text-muted-foreground">
        {github ? (
          <p className="font-medium text-foreground">
            {t(
              'apimes.feedback.warning',
              'Your issue will be public. Remove sensitive information before posting.'
            )}
          </p>
        ) : (
          t(
            'apimes.feedback.accountNote',
            'Signed out? We’ll copy your feedback and open the ticket page.'
          )
        )}
      </div>
      {github && <ApimesFeedbackChannels />}
    </>
  )
}
