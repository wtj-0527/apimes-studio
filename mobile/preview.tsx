import { createRoot } from 'react-dom/client'
import { Text, View } from 'react-native'
import {
  HomeComputerChromeProvider,
  HomeComputerStrip,
  HomeFleetSummary,
  HomeRouteButton
} from './src/home/scope/HomeComputerChrome'
import { MobileHomeBotStrip } from './src/home/bots/MobileHomeBotStrip'
import { MobileHomeFeedAskRow } from './src/home/MobileHomeFeedAskRow'
import { MobileHomeSectionHeading as Heading } from './src/home/MobileHomeSectionHeading'
import { MobileHomeTasksSection } from './src/home/MobileHomeTasksSection'
import { MobileHomeTabBar } from './src/home/tabs/MobileHomeTabBar'
import { ListRow, ListGroup } from './src/components/list/ListGroup'
import { Settings, Monitor, Laptop } from './src/components/icons/app-icons'
import { applyMobileColorScheme, getMobilePalette, spacing } from './src/theme/mobile-theme'
const mode = window.mode,
  long = mode === 'zh-long',
  empty = mode === 'zh-empty',
  en = mode === 'en-light'
applyMobileColorScheme(mode === 'zh-dark' ? 'dark' : 'light')
const c = getMobilePalette(),
  noop = () => {}
const hosts = (
  en
    ? ['Studio', 'Laptop']
    : ['工作室', '随身电脑', '设计工作室的图形处理与视频剪辑工作站', '书房', '测试机', '备用电脑']
)
  .slice(0, long ? 6 : 2)
  .map((title, i) => ({ title, id: String(i) }))
const byHost = (fn) => Object.fromEntries(hosts.map((h, i) => [h.id, fn(i)]))
const rows = (
  en
    ? ['June', 'Blue', 'Sunny', 'Panda', 'Coco']
    : ['小鹿', '阿蓝', '小麦', '团子', '可可', '柠檬', '松果', '橘子', '桃子', '小云']
)
  .slice(0, long ? 10 : 5)
  .map((name, i) => ({
    title: long && i === 0 ? '跨平台移动应用体验设计助手' : name,
    key: name,
    avatar: ['🦌', '🐳', '🌾', '🐼', '🐻', '🍋', '🐿️', '🍊', '🍑', '☁️'][i],
    state: i < 2 && !empty ? 'ask' : i === 2 ? 'work' : 'idle',
    ask:
      long && !i
        ? '请确认是否将本周的项目进展和所有用户反馈一起导出为 PDF 并分享给项目组？'
        : (en
            ? ['Export the report as a PDF?', 'Review both color schemes']
            : ['要把周报导出为 PDF 吗？', '请确认首页的两套配色']
          )[i],
    age: (en ? ['Now', '5m'] : ['刚刚', '5 分钟'])[i]
  }))
const asks = rows.filter((r) => r.state === 'ask')
createRoot(document.getElementById('root')!).render(
  <HomeComputerChromeProvider
    value={{
      hosts,
      hostStates: byHost(() => 'connected'),
      scope: { hostId: null },
      routes: byHost((i) => (i % 2 ? 'relay' : 'direct')),
      needsYouByHost: byHost((i) => Number(i < asks.length))
    }}
  >
    <View
      style={{ backgroundColor: c.groupedPage, height: window.innerHeight, paddingTop: spacing.lg }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: spacing.lg }}>
        <HomeFleetSummary />
        <View style={{ flex: 1 }} />
        <View style={{ marginRight: spacing.md }}>
          <HomeRouteButton />
        </View>
        <Settings size={23} color={c.textPrimary} />
      </View>
      <View style={{ marginTop: spacing.lg, marginBottom: spacing.sm }}>
        <HomeComputerStrip />
      </View>
      <MobileHomeBotStrip rows={rows} askingBotIds={new Set()} placeholders={0} onOpen={noop} />
      <View style={{ paddingHorizontal: spacing.lg, flex: 1 }}>
        {asks.length > 0 && (
          <>
            <Heading
              flush
              first
              title={en ? 'Needs you' : '待回复'}
              count={asks.length}
              aside={en ? 'See all' : '查看全部'}
              onAsidePress={noop}
            />
            <ListGroup>
              {asks.map((r) => (
                <MobileHomeFeedAskRow
                  key={r.key}
                  title={r.title}
                  ask={r.ask}
                  age={r.age}
                  more={0}
                  leading={<Text style={{ fontSize: 22 }}>{r.avatar}</Text>}
                  onPress={noop}
                />
              ))}
            </ListGroup>
          </>
        )}
        <Heading
          flush
          first={!asks.length}
          title={en ? 'Computers' : '电脑'}
          count={hosts.length}
          aside={en ? 'Add computer' : '添加电脑'}
          onAsidePress={noop}
        />
        <ListGroup>
          {hosts.map((h, i) => {
            const Icon = i % 2 ? Laptop : Monitor
            return (
              <ListRow
                key={h.id}
                leading={<Icon size={21} color={c.textPrimary} />}
                title={h.title}
                subtitle={
                  (en
                    ? ['Connected · Direct', 'Connected · Relay']
                    : ['已连接 · 直连', '已连接 · 中继']
                  )[i % 2]
                }
                onPress={noop}
              />
            )
          })}
        </ListGroup>
        <MobileHomeTasksSection connectedHosts={hosts} onOpen={noop} />
      </View>
      <MobileHomeTabBar
        tabs={['feed', 'bots', 'agents', 'automations', 'computers']}
        active="feed"
        bottomInset={0}
        agentsBadge={0}
        botsBadge={0}
        onSelect={noop}
      />
    </View>
  </HomeComputerChromeProvider>
)
