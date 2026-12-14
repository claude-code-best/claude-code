import { expect, test } from 'bun:test'
import { matchesModelPolicy } from '../modelPolicy.js'
const resolve = (alias: string) =>
  alias === 'best' || alias === 'opus' ? 'claude-opus-4-6' : alias

test('missing and empty model policies have opposite meanings', () => {
  expect(matchesModelPolicy('opus', undefined, resolve)).toBe(true)
  expect(matchesModelPolicy('opus', [], resolve)).toBe(false)
})
test('a restricted family never widens to a different model release', () => {
  const allowed = ['opus', 'opus-4-5']
  expect(matchesModelPolicy('claude-opus-4-5-20251101', allowed, resolve)).toBe(
    true,
  )
  expect(matchesModelPolicy('claude-opus-4-50', allowed, resolve)).toBe(false)
  expect(matchesModelPolicy('opus', allowed, resolve)).toBe(false)
  expect(matchesModelPolicy('best', ['opus'], resolve)).toBe(true)
})
