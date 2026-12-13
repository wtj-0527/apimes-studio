import { createContext, useContext, useMemo, type ReactNode } from 'react'
import { Text, View, type StyleProp, type ViewStyle } from 'react-native'
import { useMobileDefaultSessionViewPreference } from '../use-mobile-default-session-view-preference'
import { typography } from '../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles, type ThemedStyles } from '../../theme/themed-styles'
import { scaledType } from './transcript/messages/mobile-native-chat-message-styles'
import type { toolType } from './transcript/tool-results/mobile-native-chat-tool-styles'

/** Picking "终端" as the default session view draws chat sessions as a terminal transcript:
 *  monospace text, `❯` before your messages instead of a bubble, `●` before tool lines. */
const ApimesTerminalLookContext = createContext(false)

export function useApimesTerminalLook(): boolean {
  return useContext(ApimesTerminalLookContext)
}

/** The monospace face terminal-look text takes, or nothing in the chat look. */
export function useApimesTerminalFace(): { fontFamily: string } | null {
  return useApimesTerminalLook() ? TERMINAL_FACE : null
}

const TERMINAL_FACE = { fontFamily: typography.monoFamily }

/** A tool line's type roles, in the monospace face under the terminal look. */
export function useApimesToolType(type: ToolType): ToolType {
  const face = useApimesTerminalFace()
  return face
    ? {
        row: { ...type.row, ...face },
        code: { ...type.code, ...face },
        meta: { ...type.meta, ...face }
      }
    : type
}

type ToolType = ReturnType<typeof toolType>

export function ApimesTerminalLookProvider({
  children,
  terminal
}: {
  children: ReactNode
  /** Fixed look for previews; otherwise it follows the default session view. */
  terminal?: boolean
}): React.JSX.Element {
  return terminal === undefined ? (
    <FollowingDefaultView>{children}</FollowingDefaultView>
  ) : (
    <ApimesTerminalLookContext value={terminal}>{children}</ApimesTerminalLookContext>
  )
}

/** The chat overlay's root view, carrying the look the default session view picks. */
export function ApimesTerminalLookView({
  style,
  children
}: {
  style: StyleProp<ViewStyle>
  children: ReactNode
}): React.JSX.Element {
  return (
    <View style={style}>
      <FollowingDefaultView>{children}</FollowingDefaultView>
    </View>
  )
}

function FollowingDefaultView({ children }: { children: ReactNode }): React.JSX.Element {
  const { defaultView } = useMobileDefaultSessionViewPreference()
  return (
    <ApimesTerminalLookContext value={defaultView === 'terminal'}>
      {children}
    </ApimesTerminalLookContext>
  )
}

/** Your message in the terminal look: no bubble, a prompt glyph hanging in the left gutter. */
const terminalUserMessage = {
  alignSelf: 'stretch',
  maxWidth: '100%',
  paddingLeft: 20
} as const

/** The message row's styles, with your message drawn as a left-aligned prompt line in the terminal look. */
export function useApimesMessageStyles<T extends { rowUser: object; userBubble: object }>(
  sheet: ThemedStyles<T>
): T {
  const styles = useThemedStyles(sheet)
  const terminal = useApimesTerminalLook()
  return useMemo(
    () => (terminal ? { ...styles, rowUser: {}, userBubble: terminalUserMessage } : styles),
    [styles, terminal]
  )
}

/** The `❯` before your message in the terminal look; nothing in the chat look. */
export function ApimesTerminalPrompt({
  fontScale
}: {
  fontScale: number
}): React.JSX.Element | null {
  const styles = useThemedStyles(promptStylesSheet)
  const terminal = useApimesTerminalLook()
  if (!terminal) {
    return null
  }
  return (
    <Text
      style={[styles.prompt, scaledType(17, fontScale)]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      ❯
    </Text>
  )
}

/** The tool glyph in the terminal look: a dot in the glyph's own colour. */
export function ApimesTerminalToolDot({
  size,
  color
}: {
  size: number
  color: string
}): React.JSX.Element {
  return <Text style={{ color, fontSize: size * 0.7, lineHeight: size, ...TERMINAL_FACE }}>●</Text>
}

const promptStylesSheet = themedStyleSheet((colors) => ({
  prompt: {
    position: 'absolute',
    left: 0,
    top: 0,
    color: colors.agentDone,
    fontFamily: typography.monoFamily,
    fontWeight: '700'
  }
}))
