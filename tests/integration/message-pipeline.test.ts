import { describe, expect, test } from 'bun:test'
import {
  createUserMessage,
  createAssistantMessage,
  normalizeMessages,
  extractTag,
} from '../../src/utils/messages.js'

// ─── Message Structure ────────────────────────────────────────────────

describe('Message pipeline: message structure', () => {
  test("createUserMessage returns a Message with type 'user'", () => {
    const msg = createUserMessage({ content: 'hello' })
    expect(msg.type).toBe('user')
    expect(msg.message.role).toBe('user')
    expect(typeof msg.message.content).toBe('string')
    expect(msg.message.content).toBe('hello')
    expect(msg.uuid).toBeTruthy()
    expect(msg.timestamp).toBeTruthy()
  })

  test("createAssistantMessage returns a Message with type 'assistant'", () => {
    const msg = createAssistantMessage({ content: 'response' })
    expect(msg.type).toBe('assistant')
    expect(msg.message.role).toBe('assistant')
    expect(Array.isArray(msg.message.content)).toBe(true)
    expect(msg.message.content).toEqual([{ type: 'text', text: 'response' }])
    expect(msg.uuid).toBeTruthy()
  })

  test('user and assistant messages have different UUIDs', () => {
    const user = createUserMessage({ content: 'hello' })
    const assistant = createAssistantMessage({ content: 'response' })
    expect(user.uuid).not.toBe(assistant.uuid)
  })
})

// ─── Tag Extraction ───────────────────────────────────────────────────

describe('Message pipeline: tag extraction', () => {
  test('extractTag returns null for non-matching tag', () => {
    expect(extractTag('no tags here', 'think')).toBeNull()
  })

  test('extractTag returns null for empty string', () => {
    expect(extractTag('', 'think')).toBeNull()
  })

  test('extractTag requires tagName parameter', () => {
    // Exercise a JavaScript caller that omits the required second argument.
    expect(() => Reflect.apply(extractTag, undefined, ['hello'])).toThrow(
      TypeError,
    )
  })
})

// ─── Normalization ────────────────────────────────────────────────────

describe('Message pipeline: normalization', () => {
  test('normalizeMessages returns an array', () => {
    const msg = createUserMessage({ content: 'hello' })
    const result = normalizeMessages([msg])
    expect(Array.isArray(result)).toBe(true)
  })

  test('normalizeMessages preserves at least one message for simple input', () => {
    const msg = createUserMessage({ content: 'hello' })
    const result = normalizeMessages([msg])
    expect(result).toHaveLength(1)
    expect(result[0]?.message.content).toEqual([
      { type: 'text', text: 'hello' },
    ])
  })

  test('normalization keeps user and assistant text blocks in conversational order', () => {
    const messages = normalizeMessages([
      createUserMessage({
        content: [
          { type: 'text', text: 'first' },
          { type: 'text', text: 'second' },
        ],
      }),
      createAssistantMessage({ content: 'answer' }),
    ])
    expect(
      messages.map(({ message }) => [message.role, message.content]),
    ).toEqual([
      ['user', [{ type: 'text', text: 'first' }]],
      ['user', [{ type: 'text', text: 'second' }]],
      ['assistant', [{ type: 'text', text: 'answer' }]],
    ])
  })
})
