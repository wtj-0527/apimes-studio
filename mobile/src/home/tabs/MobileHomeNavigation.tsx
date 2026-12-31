import {
  useCallback,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type Ref
} from 'react'
import { Alert, Platform, View } from 'react-native'
import { MobileArtifacts } from '../../artifacts/MobileArtifacts'
import { useArtifactHosts, type ArtifactOffer } from '../../artifacts/use-artifact-hosts'
import { PickerModal } from '../../components/sheets/PickerModal'
import type { HostProfile } from '../../host-catalog/host-profile'
import { useConnectedHostPicker } from '../../host-catalog/selection/use-connected-host-picker'
import { SideRail, useSideRailStrip } from '../../layout/side-rail'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { useRouteHandoff } from '../../navigation/route-handoff'
import { useOpenMobileTasks } from '../../tasks/use-open-mobile-tasks'
import { lastVisitedHostId } from '../../worktree/navigation/last-visited-worktree-by-host'
import type { HomeHostConnections } from '../home-host-connection-projection'
import { useHomeScopeHostId } from '../scope/HomeComputerChrome'
import { HOME_BAR_SLOTS, useHomeTabOrder, type HomeDestinationId } from './home-tab-order'
import type { HomeBarItemId, HomeTabId } from './home-tabs'
import { HomeMoreSheet } from './HomeMoreSheet'
import { HOME_RAIL_MIN_HEIGHT, MobileHomeTabBar, type HomeTabBadges } from './MobileHomeTabBar'

export type HomeNavigationHandle = { openMore: () => void }

/** Home's tab bar, its More sheet, and what each destination opens. */
export function MobileHomeNavigation(props: {
  ref: Ref<HomeNavigationHandle>
  focused: boolean
  active: HomeTabId
  bottomInset: number
  badges: HomeTabBadges
  connectedHosts: HostProfile[]
  hostConnections: HomeHostConnections
  onSelect: (tab: HomeTabId) => void
}) {
  const { badges, connectedHosts, hostConnections, onSelect } = props
  const scopedHostId = useHomeScopeHostId()
  const t = useMobileTranslation()
  const router = useRouteHandoff()
  const order = useHomeTabOrder()
  const [moreOpen, setMoreOpen] = useState(false)
  const afterMore = useRef<{
    id: 'tasks' | 'settings' | 'artifacts'
    hostIds: string
    offer: ArtifactOffer
  } | null>(null)
  const openTasks = useOpenMobileTasks()
  const tasksPicker = useConnectedHostPicker(connectedHosts, hostConnections)
  const artifactsInBar = order.indexOf('artifacts') < HOME_BAR_SLOTS
  const navigationRequest = useRef(0)
  const artifacts = useArtifactHosts(connectedHosts, moreOpen)
  const currentOffer = useRef(artifacts.offer)
  useLayoutEffect(() => {
    currentOffer.current = artifacts.offer
  }, [artifacts.offer])
  const artifactPicker = useConnectedHostPicker(connectedHosts, hostConnections)
  const [library, setLibrary] = useState<{
    id: string
    isCurrent: ArtifactOffer['isCurrent']
  } | null>(null)

  const showArtifacts = (offer: ArtifactOffer) => {
    const unavailable = () => {
      Alert.alert(
        t('home.more.artifactsNeedsComputer', 'Connect a computer with Artifacts to see them')
      )
    }
    if (!offer.allCurrent()) {
      Alert.alert(t('home.more.hostsChanged', 'Connected computers changed. Try again.'))
    } else if (offer.hosts.length === 0) {
      unavailable()
    } else {
      artifactPicker.pickHost((id) => {
        if (offer.isCurrent(id)) {
          setLibrary({ id, isCurrent: offer.isCurrent })
        } else {
          unavailable()
        }
      }, offer.hosts)
    }
  }

  // Ignore a late reply after navigation or a connection change.
  const hostIds = useMemo(
    () => JSON.stringify(connectedHosts.map((host) => host.id)),
    [connectedHosts]
  )
  useLayoutEffect(
    () => () => {
      navigationRequest.current++
    },
    [props.focused, props.active, hostIds]
  )

  const open = (id: HomeBarItemId | 'settings') => {
    const request = ++navigationRequest.current
    if (id === 'settings') {
      router.push('/settings')
    } else if (id === 'tasks') {
      if (connectedHosts.length === 0) {
        Alert.alert(t('home.more.tasksNeedsComputer', 'Connect a computer to see its tasks'))
      } else {
        // The computer Home is scoped to or last used, else ask; the others' tasks are in their own page's menu.
        void lastVisitedHostId().then((lastId) => {
          if (request !== navigationRequest.current) {
            return
          }
          const known =
            connectedHosts.find((host) => host.id === scopedHostId) ??
            connectedHosts.find((host) => host.id === lastId)
          tasksPicker.pickHost(openTasks, known ? [known] : connectedHosts)
        })
      }
    } else if (id === 'artifacts') {
      if (artifactsInBar) {
        void artifacts.refresh().then((offer) => {
          if (request === navigationRequest.current) {
            showArtifacts(offer)
          }
        })
      } else {
        showArtifacts(artifacts.offer)
      }
    } else {
      onSelect(id)
    }
  }

  const openFromMore = useCallback(
    (id: HomeBarItemId | 'settings') => {
      if (id === 'settings' || id === 'tasks' || id === 'artifacts') {
        // A picker, alert or screen follows, and iOS can't present it over the sheet.
        afterMore.current = { id, hostIds, offer: currentOffer.current }
      } else {
        onSelect(id)
      }
      setMoreOpen(false)
    },
    [onSelect, hostIds]
  )
  const closeMore = useCallback(() => setMoreOpen(false), [])
  const openMore = useCallback(() => {
    navigationRequest.current++
    setMoreOpen(true)
  }, [])
  useImperativeHandle(props.ref, () => ({ openMore }), [openMore])

  const onRail = (useSideRailStrip()?.height ?? 0) >= HOME_RAIL_MIN_HEIGHT
  const [previewed, setPreviewed] = useState<readonly HomeDestinationId[] | null>(null)
  const bar = (
    <MobileHomeTabBar
      order={(onRail ? previewed : null) ?? order}
      active={props.active}
      bottomInset={props.bottomInset}
      badges={badges}
      onSelect={open}
      openMore={openMore}
      rail={onRail}
    />
  )
  // The app's one strip outlives its screens, so a covered Home gives it up; a page's leaves with the page.
  const shownOnRail = onRail && (props.focused || Platform.OS === 'web')

  return (
    <>
      {shownOnRail ? <SideRail>{bar}</SideRail> : null}
      {onRail ? <View style={{ height: props.bottomInset }} /> : bar}
      <HomeMoreSheet
        visible={moreOpen}
        order={order}
        active={props.active}
        bottomInset={props.bottomInset}
        badges={badges}
        showArtifacts={artifactsInBar || artifacts.offer.hosts.length > 0}
        onRailPreview={onRail ? setPreviewed : null}
        onOpen={openFromMore}
        onClose={closeMore}
        onAfterClose={() => {
          const next = afterMore.current
          afterMore.current = null
          setPreviewed(null)
          if (next && next.id !== 'settings' && next.hostIds !== hostIds) {
            Alert.alert(t('home.more.hostsChanged', 'Connected computers changed. Try again.'))
          } else if (next?.id === 'artifacts' && next.offer.hosts.length > 0) {
            showArtifacts(next.offer)
          } else if (next) {
            open(next.id)
          }
        }}
      />
      {library ? (
        <MobileArtifacts
          host={connectedHosts.find((host) => host.id === library.id)}
          isCurrent={library.isCurrent}
          onClose={() => setLibrary(null)}
        />
      ) : null}
      <PickerModal
        title={t('home.more.artifactsOn', 'Open Artifacts on')}
        {...artifactPicker.pickerProps}
      />
      <PickerModal
        title={t('home.listFooter.openTasksOn', 'Which computer should open Tasks?')}
        {...tasksPicker.pickerProps}
      />
    </>
  )
}
