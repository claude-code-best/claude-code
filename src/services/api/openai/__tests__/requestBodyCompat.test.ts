import { describe, expect, test } from 'bun:test'
import { buildOpenAIRequestBody } from '../requestBody.js'

const baseParams = {
  model: 'llama-3.3-70b',
  messages: [
    {
      role: 'assistant',
      content: 'answer',
      reasoning_content: 'thoughts',
      thinking: { budget: 1000 },
    },
  ],
  tools: [],
  toolChoice: undefined,
  enableThinking: false,
  maxTokens: 1024,
  temperatureOverride: 0.2,
}

describe('buildOpenAIRequestBody — compat rule wiring', () => {
  test('applies stream_options stripping for strict rules', () => {
    const body = buildOpenAIRequestBody({
      ...baseParams,
      compatRule: 'cerebras',
    })
    expect(body.stream_options).toBeUndefined()
  })

  test('drops reasoning_content and message thinking for strict rules', () => {
    const body = buildOpenAIRequestBody({ ...baseParams, compatRule: 'groq' })
    const msg = body.messages[0] as unknown as Record<string, unknown>
    expect(msg.reasoning_content).toBeUndefined()
    expect(msg.thinking).toBeUndefined()
    expect(msg.content).toBe('answer')
  })

  test('keeps reasoning_content and stream_options for deepseek', () => {
    const body = buildOpenAIRequestBody({
      ...baseParams,
      compatRule: 'deepseek',
    })
    expect(body.stream_options).toEqual({ include_usage: true })
    const msg = body.messages[0] as unknown as Record<string, unknown>
    expect(msg.reasoning_content).toBe('thoughts')
  })

  test('leaves body untouched when no compat rule is supplied', () => {
    const body = buildOpenAIRequestBody(baseParams)
    expect(body.stream_options).toEqual({ include_usage: true })
    const msg = body.messages[0] as unknown as Record<string, unknown>
    expect(msg.reasoning_content).toBe('thoughts')
    expect(msg.thinking).toEqual({ budget: 1000 })
  })

  test('does not mutate the caller messages array', () => {
    const before = JSON.stringify(baseParams.messages)
    buildOpenAIRequestBody({ ...baseParams, compatRule: 'cerebras' })
    expect(JSON.stringify(baseParams.messages)).toBe(before)
  })
})
