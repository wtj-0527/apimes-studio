// A question already answered: the bot's words, with your answer as your own bubble in the chat you gave it
// in, and as a quiet line in any other chat that shows the question.
import { useContext, type ReactNode } from 'react'
import { Text, View } from 'react-native'
import { stripSentImagePromptMarkers } from '../../../../../../src/shared/native-chat/transcript/images/native-chat-sent-image-prompt-markers'
import { MobileBotItemCommentImages } from '../../../../bots/items/MobileBotItemCommentAttachments'
import { useMobileTranslation } from '../../../../i18n/use-mobile-translation'
import { INLINE_TEXT_SELECTION } from '../../../../platform/text-selection/inline-text-selection'
import { spacing } from '../../../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../../../theme/themed-styles'
import type { MobileBotQuestionLive } from '../bot-questions/mobile-bot-question-reads'
import {
  mobileBotQuestionAnsweredIn,
  type MobileBotQuestionPlace
} from '../bot-questions/mobile-bot-question-send'
import type { MobileBotQuestionAnswer } from '../bot-questions/mobile-bot-question-state'
import { chatCardQuestionType, chatCardTextType } from '../kit/mobile-native-chat-card-layout'
import { MobileNativeChatRowOverlaysContext } from '../message-actions/mobile-native-chat-row-overlays'
import { useMobileNativeChatRowVisible } from '../viewport/mobile-native-chat-row-visibility'
import { stylesSheet as messageStylesSheet } from './mobile-native-chat-message-styles'

export function MobileNativeChatBotItemAnswered({
  question,
  questionId,
  place,
  itemContext,
  links,
  picture,
  live,
  rowId,
  fontScale
}: {
  question: string
  questionId: string | undefined
  place: MobileBotQuestionPlace
  itemContext: string | null
  links: ReactNode
  picture: ReactNode
  live: MobileBotQuestionLive
  rowId: string
  fontScale: number
}): React.JSX.Element {
  const styles = useThemedStyles(stylesSheet)
  const message = useThemedStyles(messageStylesSheet)
  const { imageSource } = useContext(MobileNativeChatRowOverlaysContext)
  const t = useMobileTranslation()
  const given = live.kind === 'answered' ? live.answers : []
  const isHere = ({ requestId }: MobileBotQuestionAnswer): boolean =>
    questionId !== undefined && mobileBotQuestionAnsweredIn(questionId, requestId) === place
  const answers = given.filter(isHere)
  const elsewhere = given.filter((answer) => !isHere(answer))
  const visible = useMobileNativeChatRowVisible(
    answers.some(({ images }) => images.length > 0) ? rowId : null
  )
  return (
    <View testID="bot-item-chat-answered">
      <Text
        selectable={INLINE_TEXT_SELECTION}
        style={[styles.words, chatCardQuestionType(fontScale)]}
      >
        {question}
      </Text>
      {itemContext ? (
        <Text style={[styles.context, chatCardTextType(fontScale)]}>{itemContext}</Text>
      ) : null}
      {elsewhere.map(({ key, text, images }) => {
        const words = stripSentImagePromptMarkers(text, images.length).trim()
        return (
          <Text
            key={key}
            numberOfLines={3}
            style={[styles.context, chatCardTextType(fontScale)]}
            testID="bot-item-chat-answered-elsewhere"
          >
            {words
              ? t('chat.question.answeredWith', 'Answered: {{answer}}', { answer: words })
              : t('chat.question.answered', 'Answered')}
          </Text>
        )
      })}
      {links}
      {picture ? <View style={styles.picture}>{picture}</View> : null}
      {answers.map(({ key, text, images }) => {
        const words = stripSentImagePromptMarkers(text, images.length).trim()
        return (
          <View key={key} style={styles.answer}>
            {images.length > 0 ? (
              <MobileBotItemCommentImages
                images={images}
                source={imageSource ?? null}
                inChat
                visible={visible}
              />
            ) : null}
            {words ? (
              <View style={styles.bubble}>
                <View style={message.userBubble}>
                  <Text
                    selectable={INLINE_TEXT_SELECTION}
                    style={[styles.answerWords, chatCardQuestionType(fontScale)]}
                  >
                    {words}
                  </Text>
                </View>
              </View>
            ) : null}
          </View>
        )
      })}
    </View>
  )
}

const stylesSheet = themedStyleSheet((colors) => ({
  words: { color: colors.chatForegroundStrong },
  context: { marginTop: spacing.xxs, color: colors.textMuted },
  picture: { marginTop: spacing.sm },
  answer: { marginTop: spacing.lg, gap: spacing.sm },
  // Only the words hug the right: the pictures measure the width they are given.
  bubble: { alignItems: 'flex-end' },
  answerWords: { color: colors.textPrimary }
}))
