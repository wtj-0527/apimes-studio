import { expect, it } from 'vitest'
import { feedbackOptions } from './feedback-options'

it('keeps private tickets off the public issue tracker', () => {
  expect(
    Object.fromEntries(feedbackOptions((_, fallback) => fallback).map(({ id, url }) => [id, url]))
  ).toEqual({
    ticket: 'https://www.apimes.com/tickets?new=1&category=studio',
    public: 'https://github.com/wtj-0527/apimes-studio-feedback/issues/new/choose'
  })
})
