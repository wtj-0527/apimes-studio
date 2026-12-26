// An older per-repository rule on a bot's GitHub page: which bot answers there and who may ask.
import { useState } from 'react'
import { BookMarked } from '../../components/icons/app-icons'
import { createGitHubRepositoryRuleHook } from '../../../../src/shared/bots/use-github-repository-rule'
import type { RepositoryRequest } from '../../../../src/shared/connector-bot-github-contract'
import { TextField } from '../../components/composer-input/TextField'
import { ListRow } from '../../components/list/ListGroup'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import type { PhoneBot } from '../core/host-bots-operations'

const useGitHubRepositoryRule = createGitHubRepositoryRuleHook(useState)

export function RepositoryRow(props: {
  name: string
  bots: readonly PhoneBot[]
  scope: RepositoryRequest
  online: boolean
  save: (request: RepositoryRequest) => Promise<boolean>
}) {
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const editor = useGitHubRepositoryRule(props.bots, props.scope, props.save)
  const inherit = t('bots.github.inherit', 'Use account rules')
  const label = t('bots.github.repoBot', 'Repository bot')
  return (
    <>
      <ListRow
        title={props.name}
        leading={<BookMarked size={18} color={colors.textSecondary} />}
        value={
          props.scope.rule
            ? (props.bots.find((b) => b.id === props.scope.rule?.botId)?.name ?? label)
            : inherit
        }
        onPress={() => editor.setOpen(!editor.open)}
      />
      {editor.open && (
        <>
          {[{ id: null, name: inherit }, ...editor.choices].map((choice) => (
            <ListRow
              key={choice.id ?? 'inherit'}
              title={choice.name}
              selected={editor.botId === choice.id}
              accessibilityRole="radio"
              onPress={() => editor.choose(choice.id)}
            />
          ))}
          {editor.botId && (
            <TextField
              label={t(
                'bots.github.repoUsers',
                'Only me unless GitHub user IDs are added (comma-separated, up to 50)'
              )}
              value={editor.ids}
              onChangeText={editor.setIds}
              autoCorrect={false}
              editable={!editor.busy}
            />
          )}
          <ListRow
            accent
            title={t('common.save', 'Save')}
            disabled={!props.online || editor.busy || !editor.valid}
            onPress={() => void editor.submit()}
          />
        </>
      )}
    </>
  )
}
