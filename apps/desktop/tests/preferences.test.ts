import { expect, it } from 'vitest'
import { defaultPreferences, parsePreferences } from '../src/renderer/src/domain/preferences'

it.each([null, '', '{broken', '42', '[]', '"Python"'])('restores defaults for %s', (saved) => {
  expect(parsePreferences(saved)).toEqual(defaultPreferences)
})

it('keeps valid fields and replaces invalid or missing ones', () => {
  expect(parsePreferences('{"language":"Python","mode":"Unknown"}')).toEqual({
    language: 'Python',
    mode: 'Explanation',
    speed: 'Normal',
  })
  expect(parsePreferences('{"language":"C++","mode":"Full solution","speed":"Fast"}')).toEqual({
    language: 'C++',
    mode: 'Full solution',
    speed: 'Fast',
  })
})
