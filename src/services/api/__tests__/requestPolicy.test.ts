import { describe, expect, test } from 'bun:test'
import type { MessageContent, UserMessage } from '@ant/model-provider/types'
import {
  adjustParamsForNonStreaming,
  getPreviousRequestIdFromMessages,
  MAX_NON_STREAMING_TOKENS,
  stripExcessMediaItems,
} from '../requestPolicy.js'

const uuid = '21b03fc7-ab0c-453b-8846-b4e858876022'
function user(content: MessageContent): UserMessage {
  return { type: 'user', uuid, message: { content } }
}

const image = {
  type: 'image',
  source: { type: 'url', url: 'https://example.test/sample.png' },
} as const
const document = {
  type: 'document',
  source: { type: 'text', media_type: 'text/plain', data: 'contents' },
} as const
const text = { type: 'text', text: 'preserved' } as const
const result = {
  type: 'tool_result' as const,
  tool_use_id: 'call',
  content: [document, text],
}

describe('request policy', () => {
  test('preserves the original array when the media limit is satisfied', () => {
    const history = [user('question'), user([image, result])]
    expect(stripExcessMediaItems(history, 2)).toBe(history)
  })

  test('removes nested media first without modifying the conversation', () => {
    const first = user([image, result])
    const last = user([image])
    const output = stripExcessMediaItems([first, last], 2)
    expect(output[0]?.message.content).toEqual([
      image,
      { ...result, content: [text] },
    ])
    expect(result.content).toEqual([document, text])
    expect(output[1]).toBe(last)
  })

  test('skips non-media blocks and preserves recent media', () => {
    const prompt = user('question')
    const old = user([text, document, image])
    const last = user([result])
    const output = stripExcessMediaItems([prompt, old, last], 1)
    expect(output[0]).toBe(prompt)
    expect(output[1]?.message.content).toEqual([text])
    expect(output[2]).toBe(last)
  })

  test('derives request IDs from the remaining history after rollback', () => {
    const assistant = { type: 'assistant', uuid, requestId: 'first' } as const
    const newer = { ...assistant, requestId: 'latest' }
    expect(
      getPreviousRequestIdFromMessages([assistant, newer, user('q')]),
    ).toBe('latest')
    expect(getPreviousRequestIdFromMessages([assistant, user('q')])).toBe(
      'first',
    )
    expect(getPreviousRequestIdFromMessages([user('q')])).toBeUndefined()
  })

  test('caps thinking and output together without changing streaming retries', () => {
    const params = {
      max_tokens: 128000,
      thinking: { type: 'enabled' as const, budget_tokens: 90000 },
      model: 'fixture',
    }
    expect(
      adjustParamsForNonStreaming(params, MAX_NON_STREAMING_TOKENS),
    ).toEqual({
      max_tokens: 64000,
      thinking: { type: 'enabled', budget_tokens: 63999 },
      model: 'fixture',
    })
    expect(params.max_tokens).toBe(128000)
    expect(params.thinking.budget_tokens).toBe(90000)
  })

  test('keeps lower token limits and adaptive thinking intact', () => {
    const params = { max_tokens: 8192, thinking: { type: 'adaptive' as const } }
    expect(
      adjustParamsForNonStreaming(params, MAX_NON_STREAMING_TOKENS),
    ).toEqual(params)
  })
})
