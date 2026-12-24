const R = require('react'),
  { View, Text } = require('react-native'),
  I = require('./src/components/icons/app-icons')
module.exports = {
  terminalBundledFontCss: () => '',
  ...I,
  useHostDisplay: (h) => h,
  useReduceMotion: () => true,
  MotionView: View,
  pressFeedbackStyle: () => null,
  isConnectionDialing: () => false,
  useOpenHomeNetwork: () => () => {},
  ROUTE_ICONS: { direct: I.Network, relay: I.Server },
  useSharedValue: (v) => ({ get: () => v, set: () => {} }),
  useAnimatedStyle: (f) => f(),
  withTiming: (v) => v,
  ReduceMotion: {},
  View,
  PickerModal: () => null,
  useConnectedHostPicker: () => ({}),
  useMobileTranslation: () => (k, d, p) =>
    window.mode.startsWith('en')
      ? d.replace('{{online}}', p?.online).replace('{{count}}', p?.count)
      : {
          'home.fleet.routes': '网络',
          'home.fleet.all': '全部',
          'home.fleet.summary': p?.online + ' 台电脑在线，共 ' + p?.count + ' 台',
          'home.sections.tasks': '任务',
          'home.tabs.feed': '首页',
          'home.tabs.bots': '助手',
          'home.tabs.agents': '会话',
          'home.tabs.automations': '自动化',
          'home.tabs.computers': '电脑'
        }[k] || d,
  AgentRowVisibilityContext: R.createContext(null),
  useAgentListViewability: () => ({}),
  botFaceState: (r) => (r.state === 'work' ? 'new' : r.state),
  MobileBotAvatar: ({ avatar, size }) =>
    R.createElement(
      Text,
      { style: { fontSize: size * 0.77, lineHeight: size, textAlign: 'center' } },
      avatar
    ),
  SwipeRowActions: ({ children }) => children((x) => x),
  MiddleClippedText: ({ text, style, children }) =>
    R.createElement(Text, { style }, text || children)
}
