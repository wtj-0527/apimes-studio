import { defineFixture } from '../../component-fixtures/component-fixture'
import { getDefaultSettings } from '#shared/orca-profiles/constants'
import { UnexpectedSignoutCardBody } from './UnexpectedSignoutCardBody'

export const signedOut = defineFixture({
  width: 360,
  render: () => (
    <UnexpectedSignoutCardBody email="ada@example.test" canConnect onDismiss={() => {}} />
  )
})

export const signedOutChinese = defineFixture({
  ...signedOut,
  store: { settings: { ...getDefaultSettings('/tmp'), uiLanguage: 'zh' } }
})

/** The longest copy and address in the narrowest card. */
export const signedOutLong = defineFixture({
  width: 300,
  store: { settings: { ...getDefaultSettings('/tmp'), uiLanguage: 'de' } },
  render: () => (
    <UnexpectedSignoutCardBody
      email="alexandria.montgomery-featherstone@engineering.example.test"
      canConnect
      onDismiss={() => {}}
    />
  )
})

/** Signed out here without APIMes hearing of it. */
export const unsent = defineFixture({
  width: 360,
  render: () => <UnexpectedSignoutCardBody unsent email={null} canConnect onDismiss={() => {}} />
})

export const unsentLong = defineFixture({
  ...unsent,
  width: 300,
  store: { settings: { ...getDefaultSettings('/tmp'), uiLanguage: 'de' } }
})
