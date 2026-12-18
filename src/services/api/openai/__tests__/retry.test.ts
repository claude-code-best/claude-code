import { describe, expect, test } from 'bun:test'
import {
  DEFAULT_OPENAI_MAX_RETRIES,
  getOpenAIMaxRetries,
  getOpenAIRetryDelayMs,
  isRetryableOpenAIError,
} from '../retry.js'

function httpError(
  status: number,
  message: string,
  headers?: Record<string, string>,
): Error {
  const error = new Error(message) as Error & {
    status?: number
    headers?: Headers
  }
  error.status = status
  if (headers) error.headers = new Headers(headers)
  return error
}

describe('getOpenAIMaxRetries', () => {
  test('defaults to 5', () => {
    expect(getOpenAIMaxRetries({})).toBe(DEFAULT_OPENAI_MAX_RETRIES)
    expect(DEFAULT_OPENAI_MAX_RETRIES).toBe(5)
  })

  test('OPENAI_MAX_RETRIES wins over CLAUDE_CODE_MAX_RETRIES', () => {
    expect(
      getOpenAIMaxRetries({
        OPENAI_MAX_RETRIES: '2',
        CLAUDE_CODE_MAX_RETRIES: '9',
      }),
    ).toBe(2)
    expect(getOpenAIMaxRetries({ CLAUDE_CODE_MAX_RETRIES: '3' })).toBe(3)
  })

  test('ignores invalid values and accepts 0', () => {
    expect(getOpenAIMaxRetries({ OPENAI_MAX_RETRIES: 'abc' })).toBe(5)
    expect(getOpenAIMaxRetries({ OPENAI_MAX_RETRIES: '-1' })).toBe(5)
    expect(getOpenAIMaxRetries({ OPENAI_MAX_RETRIES: '0' })).toBe(0)
  })
})

describe('isRetryableOpenAIError', () => {
  test('retries rate limits, timeouts, conflicts and 5xx', () => {
    expect(isRetryableOpenAIError(httpError(429, 'rate limited'))).toBe(true)
    expect(isRetryableOpenAIError(httpError(408, 'timeout'))).toBe(true)
    expect(isRetryableOpenAIError(httpError(409, 'lock timeout'))).toBe(true)
    expect(isRetryableOpenAIError(httpError(500, 'internal'))).toBe(true)
    expect(isRetryableOpenAIError(httpError(503, 'unavailable'))).toBe(true)
  })

  test('retries connection failures', () => {
    const error = Object.assign(new Error('Connection error.'), {
      name: 'APIConnectionError',
    })
    expect(isRetryableOpenAIError(error)).toBe(true)
  })

  test('retries gateway outage messages sent as 400', () => {
    expect(
      isRetryableOpenAIError(
        httpError(400, 'service failure: upstream request failed'),
      ),
    ).toBe(true)
    expect(
      isRetryableOpenAIError(httpError(400, 'all replicas at capacity')),
    ).toBe(true)
    expect(
      isRetryableOpenAIError(httpError(400, 'socket connection was closed')),
    ).toBe(true)
  })

  test('does not retry permanent failures', () => {
    expect(
      isRetryableOpenAIError(
        httpError(404, 'service failure: endpoint not found'),
      ),
    ).toBe(false)
    expect(isRetryableOpenAIError(httpError(400, 'invalid api key'))).toBe(
      false,
    )
    expect(
      isRetryableOpenAIError(httpError(400, 'maximum context length exceeded')),
    ).toBe(false)
    expect(
      isRetryableOpenAIError(httpError(400, 'invalid_request_error')),
    ).toBe(false)
    expect(isRetryableOpenAIError(httpError(400, 'insufficient_quota'))).toBe(
      false,
    )
    expect(
      isRetryableOpenAIError(
        httpError(401, 'service failure: authentication rejected'),
      ),
    ).toBe(false)
    expect(isRetryableOpenAIError(httpError(403, 'forbidden'))).toBe(false)
  })

  test('never retries aborts', () => {
    expect(
      isRetryableOpenAIError(
        Object.assign(new Error('Request was aborted.'), {
          name: 'AbortError',
        }),
      ),
    ).toBe(false)
    expect(
      isRetryableOpenAIError(
        Object.assign(new Error('Request was aborted.'), {
          name: 'APIUserAbortError',
        }),
      ),
    ).toBe(false)
  })
})

describe('getOpenAIRetryDelayMs', () => {
  test('honours retry-after-ms and retry-after headers', () => {
    expect(
      getOpenAIRetryDelayMs(
        1,
        httpError(429, 'x', { 'retry-after-ms': '120' }),
      ),
    ).toBe(120)
    expect(
      getOpenAIRetryDelayMs(1, httpError(429, 'x', { 'retry-after': '3' })),
    ).toBe(3000)
    const inFiveSeconds = new Date(Date.now() + 5_000).toUTCString()
    const dateDelay = getOpenAIRetryDelayMs(
      1,
      httpError(429, 'x', { 'retry-after': inFiveSeconds }),
    )
    expect(dateDelay).toBeGreaterThan(4_000)
    expect(dateDelay).toBeLessThanOrEqual(5_000)
  })

  test('caps server-provided delays', () => {
    expect(
      getOpenAIRetryDelayMs(1, httpError(429, 'x', { 'retry-after': '3600' })),
    ).toBe(32_000)
  })

  test('backs off exponentially with jitter and caps the base delay', () => {
    const first = getOpenAIRetryDelayMs(1)
    const second = getOpenAIRetryDelayMs(2)
    const capped = getOpenAIRetryDelayMs(20)

    expect(first).toBeGreaterThanOrEqual(250)
    expect(first).toBeLessThanOrEqual(500)
    expect(second).toBeGreaterThanOrEqual(500)
    expect(second).toBeLessThanOrEqual(1000)
    expect(capped).toBeGreaterThanOrEqual(16_000)
    expect(capped).toBeLessThanOrEqual(32_000)
  })
})
