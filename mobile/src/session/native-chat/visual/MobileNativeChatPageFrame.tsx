import { useMemo } from 'react'
import { Text, View } from 'react-native'
import {
  buildNativeChatPageDocument,
  pageUsesOutsideFiles
} from '../../../../../src/shared/native-chat/visuals/native-chat-page-document'
import { useMobileTranslation } from '../../../i18n/use-mobile-translation'
import { useRouteShown } from '../../../navigation/route-shown'
import { spacing, typography } from '../../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../../theme/themed-styles'
import {
  MOBILE_NATIVE_CHAT_VISUAL_FRAME_PATH,
  mobileNativeChatVisualDocumentMessage
} from './mobile-native-chat-visual-frame-contract'

const RUNS_SCRIPTS = /<script\b|\son[a-z]+\s*=|javascript:/i

export function pageRunsScripts(html: string): boolean {
  return RUNS_SCRIPTS.test(html)
}

/** A chat's HTML file run as a page in the shell's visual frame. Its scripts stop once the screen is hidden. */
export function MobileNativeChatPageFrame({ html }: { html: string }): React.JSX.Element {
  const t = useMobileTranslation()
  const styles = useThemedStyles(stylesSheet)
  const shown = useRouteShown()
  const title = t('components.htmlPreview.title', 'HTML preview')
  const leavesOut = useMemo(
    () => pageUsesOutsideFiles(new DOMParser().parseFromString(html, 'text/html')),
    [html]
  )
  return (
    <View style={styles.container}>
      {leavesOut ? (
        <Text style={styles.notice}>
          {t(
            'components.htmlPreview.limits',
            'Images and files from outside the page aren’t loaded.'
          )}
        </Text>
      ) : null}
      {shown ? (
        <iframe
          key={html}
          title={title}
          src={MOBILE_NATIVE_CHAT_VISUAL_FRAME_PATH}
          // Never allow-same-origin: the opaque origin keeps the page away from the app's.
          sandbox="allow-scripts"
          referrerPolicy="no-referrer"
          style={IFRAME_STYLE}
          onLoad={(event) =>
            event.currentTarget.contentWindow?.postMessage(
              mobileNativeChatVisualDocumentMessage(buildNativeChatPageDocument(html), title),
              '*'
            )
          }
        />
      ) : null}
    </View>
  )
}

// A page is drawn as authored, on a white ground, whatever the app's theme.
const IFRAME_STYLE = {
  border: 'none',
  width: '100%',
  flex: 1,
  minHeight: 0,
  backgroundColor: '#ffffff',
  colorScheme: 'light'
} as const

const stylesSheet = themedStyleSheet((colors) => ({
  container: { flex: 1 },
  notice: {
    color: colors.textMuted,
    fontSize: typography.metaSize,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm
  }
}))
