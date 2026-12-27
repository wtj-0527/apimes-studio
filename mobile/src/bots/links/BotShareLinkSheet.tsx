// A shared bot's link opened on the phone: New bot › From a link, already on that link's review.
import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import { Alert } from 'react-native'
import { useRouter } from 'expo-router'
import { getUiIntlLocale } from '../../i18n/ui-intl-locale'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { NewWorkspaceLoadingDrawer } from '../../new-workspace/NewWorkspaceLoadingDrawer'
import { botPlaceClient, type useOpenBotHome } from '../chats/use-open-bot-home'
import { MobileNewBotSheet } from '../create/MobileNewBotSheet'
import { pairedNewBotComputers } from '../create/new-bot-computers'
import { botLinkUnreachableLine } from './bot-link-copy'
import { askToPairForLink } from './bot-link-pair-alert'
import { useBotLinkHostAnswers } from './use-bot-link-host-answers'

export function BotShareLinkSheet({
  link,
  openBotHome,
  onDone
}: {
  link: string
  /** The router's own, which outlives this sheet. */
  openBotHome: ReturnType<typeof useOpenBotHome>
  onDone: () => void
}) {
  const t = useMobileTranslation()
  const router = useRouter()
  const { hosts, answers, computers, clientFor, failed } = useBotLinkHostAnswers()
  const [open, setOpen] = useState(true)
  const settled = useRef(false)
  const places = useMemo(
    () =>
      (answers ?? []).flatMap(({ hostId, answer }) => {
        const computer = computers.get(hostId)
        // A computer that dropped during the wait keeps its listing in `computers` only.
        return computer ? [answer.kind === 'unreachable' ? { ...computer, answer } : computer] : []
      }),
    [answers, computers]
  )
  const choices = useMemo(() => {
    const names = new Map(hosts.map((host) => [host.id, host.name]))
    return pairedNewBotComputers(
      places,
      ({ serverLabel, pairedHostId }) => serverLabel ?? names.get(pairedHostId) ?? '',
      t
    )
  }, [places, hosts, t])
  const first = choices.find((computer) => computer.refusal === undefined)
  const placeOf = (id: string) => computers.get(id)
  const pairedClientFor = (id: string) => {
    const place = placeOf(id)
    return place ? clientFor(place.pairedHostId) : null
  }

  const explain = useEffectEvent(() => {
    if (hosts.length === 0 && !failed) {
      askToPairForLink(t, () => router.push('/pair'))
      return
    }
    const silent = choices.filter(({ id }) => {
      const kind = places.find(({ key }) => key === id)?.answer.kind
      return kind === 'unreachable' || kind === 'unreadable'
    })
    const refusals = choices.flatMap((computer) =>
      computer.refusal && !silent.includes(computer) ? [computer.refusal] : []
    )
    const unreachable =
      silent.length > 0 || refusals.length === 0
        ? [
            botLinkUnreachableLine(
              t,
              silent.map(({ label }) => label),
              getUiIntlLocale()
            )
          ]
        : []
    Alert.alert(
      t('bots.link.openFailed', 'Couldn’t open this link'),
      [...unreachable, ...refusals].join('\n')
    )
  })
  const done = useEffectEvent(onDone)
  const nowhere = answers !== null && first === undefined
  useEffect(() => {
    if (nowhere && !settled.current) {
      settled.current = true
      explain()
      done()
    }
  }, [nowhere])

  if (answers === null || !first) {
    return (
      <NewWorkspaceLoadingDrawer visible={answers === null} download={null} onCancel={onDone} />
    )
  }
  return (
    <MobileNewBotSheet
      visible={open}
      openedLink={link}
      computerId={first.id}
      computers={choices}
      botsOn={(id) => {
        const answer = placeOf(id)?.answer
        return answer?.kind === 'bots' ? answer.bots : []
      }}
      clientFor={(id) => {
        const place = placeOf(id)
        const paired = pairedClientFor(id)
        return place && paired ? botPlaceClient(paired, place) : null
      }}
      pairedClientFor={pairedClientFor}
      onClose={() => setOpen(false)}
      onAfterClose={() => {
        // A picker opened over the form also closes its drawer.
        if (!open) {
          onDone()
        }
      }}
      onOpenBot={(bot, computer, homeDraft) => {
        setOpen(false)
        const place = placeOf(computer.id)
        if (place) {
          openBotHome(place, bot, { homeDraft })
        }
      }}
      onCreated={(bot, computer) => {
        setOpen(false)
        const place = placeOf(computer.id)
        if (place) {
          openBotHome(place, bot)
        }
      }}
    />
  )
}

/** The phone installs no skills, so a shared skill's link says where to open it. */
export function SkillShareLinkNotice({ onDone }: { onDone: () => void }) {
  const t = useMobileTranslation()
  const shown = useRef(false)
  const tell = useEffectEvent(() => {
    Alert.alert(
      t('bots.link.skillTitle', 'Open this link on your computer'),
      t(
        'bots.link.skillOnComputer',
        'This link shares a skill. Skills are installed in APIMes on a computer.'
      )
    )
    onDone()
  })
  useEffect(() => {
    if (!shown.current) {
      shown.current = true
      tell()
    }
  }, [])
  return null
}
