import { describe, expect, test } from 'bun:test'
import { deriveFirstPrompt } from '../firstPrompt.js'

describe('deriveFirstPrompt', () => {
  test('uses the first text block and normalizes whitespace', () => {
    expect(
      deriveFirstPrompt({
        message: {
          content: [
            { type: 'tool_result', tool_use_id: 'test', content: 'skip' },
            { type: 'text', text: '  a\nb  c ' },
            { type: 'text', text: 'skip' },
          ],
        },
      }),
    ).toBe('a b c')
  })
  test('caps title length and supplies a fallback for absent or blank messages', () => {
    expect(
      deriveFirstPrompt({ message: { content: 'a'.repeat(120) } }),
    ).toHaveLength(100)
    for (const message of [undefined, {}, { message: { content: '\t' } }]) {
      expect(deriveFirstPrompt(message)).toBe('Branched conversation')
    }
  })
})
