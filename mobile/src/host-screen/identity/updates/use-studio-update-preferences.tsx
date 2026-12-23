import { useState } from 'react'
import type { UpdatePreference } from '../../../../../src/shared/rpc-contract/updater/updater-params'
import type { UpdateCardSnapshot } from '../../../../../src/shared/updater/update-card'
import { UPDATE_DELAY_DAY_OPTIONS } from '../../../../../src/shared/updater/update-delay'
import { ListRow } from '../../../components/list/ListGroup'
import { PickerModal } from '../../../components/sheets/PickerModal'
import { useMobileTranslation } from '../../../i18n/use-mobile-translation'

type Field = 'mode' | 'delay'
export function useStudioUpdatePreferences({
  card,
  supported,
  disabled,
  save
}: {
  supported: boolean
  card: UpdateCardSnapshot
  disabled: boolean
  save: (change: UpdatePreference) => Promise<void>
}) {
  const t = useMobileTranslation()
  const [picker, setPicker] = useState<Field | null>(null)
  const [saving, setSaving] = useState<Field | null>(null)
  const [failed, setFailed] = useState<Field | null>(null)
  const policy = supported ? card.preferences : undefined
  const locked = policy?.mode === 'disabled' || policy?.mode === 'forced'
  const minimum = policy?.mode === 'minimum'
  const managed = t('studioUpdate.managed', 'Set by your team')
  const error = t('studioUpdate.saveFailed', 'Could not save this setting. Try again.')
  const pending = t('studioUpdate.saving', 'Saving…')
  const modeTitle = t('studioUpdate.mode', 'Automatic updates')
  const delayTitle = t('studioUpdate.delayTitle', 'Update delay')
  const modes = [
    {
      value: 'auto',
      label: t('studioUpdate.auto', 'Automatic'),
      subtitle: t(
        'studioUpdate.modeAutoDescription',
        'Downloads eligible updates and restarts to install them automatically.'
      )
    },
    {
      value: 'notify',
      label: t('studioUpdate.notify', 'Notify only'),
      subtitle: t(
        'studioUpdate.modeNotifyDescription',
        'Checks in the background and notifies you when an update is ready.'
      )
    },
    {
      value: 'off',
      label: t('studioUpdate.off', 'Off'),
      disabled: minimum,
      subtitle: t(
        'studioUpdate.modeOffDescription',
        'No background checks. Check manually anytime.'
      )
    }
  ] as const
  const days = (value: number) =>
    value === 0
      ? t('studioUpdate.immediate', 'Immediately')
      : value === 1
        ? t('studioUpdate.oneDay', '1 day')
        : t('studioUpdate.days', '{{days}} days', { days: value })
  const choices = UPDATE_DELAY_DAY_OPTIONS.includes(card.delayDays)
    ? UPDATE_DELAY_DAY_OPTIONS
    : [...UPDATE_DELAY_DAY_OPTIONS, card.delayDays].sort((a, b) => a - b)
  const blocked = disabled || saving !== null
  const select = async (field: Field, change: UpdatePreference) => {
    if (
      blocked ||
      !policy ||
      ('mode' in change
        ? change.mode === card.mode || locked || (minimum && change.mode === 'off')
        : change.delayDays === card.delayDays || policy.delayLocked || policy.mode === 'disabled')
    ) {
      return
    }
    setFailed(null)
    setSaving(field)
    try {
      await save(change)
    } catch {
      setFailed(field)
    } finally {
      setSaving(null)
    }
  }
  const delayVisible =
    policy?.mode !== 'disabled' &&
    (card.mode !== 'off' || policy?.delayLocked || policy?.mode === 'forced')
  return {
    modeRow: (
      <ListRow
        wrapTitle
        title={modeTitle}
        value={saving === 'mode' ? pending : modes.find((item) => item.value === card.mode)?.label}
        subtitle={
          failed === 'mode'
            ? error
            : locked
              ? managed
              : minimum
                ? t('studioUpdate.minimum', 'Your team requires updates to stay enabled.')
                : undefined
        }
        subtitleLines={0}
        {...(policy && !locked
          ? { picker: true, disabled: blocked, onPress: () => setPicker('mode') }
          : {})}
      />
    ),
    delayRow: delayVisible ? (
      <ListRow
        wrapTitle
        title={delayTitle}
        value={saving === 'delay' ? pending : days(card.delayDays)}
        subtitle={failed === 'delay' ? error : policy?.delayLocked ? managed : undefined}
        subtitleLines={0}
        {...(policy && !policy.delayLocked
          ? { picker: true, disabled: blocked, onPress: () => setPicker('delay') }
          : {})}
      />
    ) : null,
    pickers: (
      <>
        <PickerModal
          visible={picker === 'mode' && !locked && !!policy}
          title={modeTitle}
          selected={card.mode}
          options={modes.map((item) => ({ ...item, subtitleLines: 0 }))}
          onSelect={(mode) => void select('mode', { mode })}
          onClose={() => setPicker(null)}
        />
        <PickerModal
          visible={picker === 'delay' && !!policy && !policy.delayLocked && !!delayVisible}
          title={delayTitle}
          selected={String(card.delayDays)}
          options={choices.map((day) => ({ value: String(day), label: days(day) }))}
          onSelect={(value) => void select('delay', { delayDays: Number(value) })}
          onClose={() => setPicker(null)}
        />
      </>
    )
  }
}
