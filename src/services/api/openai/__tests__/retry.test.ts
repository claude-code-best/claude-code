import { describe, expect, test, setSystemTime } from 'bun:test'
import {
  DEFAULT_OPENAI_MAX_RETRIES,
  DEFAULT_OPENAI_UPSTREAM_MAX_RETRIES,
  OPENAI_MAX_DELAY_MS,
  OPENAI_UPSTREAM_MAX_DELAY_MS,
  OpenAIStreamTruncatedError,
  getOpenAIMaxRetries,
  getOpenAIRetryAfterMs,
  getOpenAIRetryBudget,
  getOpenAIRetryDelayMs,
  isRetryableOpenAIError,
  isUpstreamCapacityError,
} from '../retry.js'

function httpError(
  status: number,
  message: string,
  headers?: Record<string, string>,
  code?: string,
): Error {
  const error = new Error(message) as Error & {
    status?: number
    headers?: Headers
    code?: string
  }
  error.status = status
  if (headers) error.headers = new Headers(headers)
  if (code) error.code = code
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

  test('malformed OPENAI_MAX_RETRIES does not hide a valid fallback', () => {
    expect(
      getOpenAIMaxRetries({
        OPENAI_MAX_RETRIES: 'abc',
        CLAUDE_CODE_MAX_RETRIES: '0',
      }),
    ).toBe(0)
  })
})

describe('getOpenAIRetryBudget', () => {
  test('uses five retries and a 32s cap for a plain transient failure', () => {
    const budget = getOpenAIRetryBudget(httpError(503, 'unavailable'), {})
    expect(budget.maxRetries).toBe(DEFAULT_OPENAI_MAX_RETRIES)
    expect(budget.maxDelayMs).toBe(OPENAI_MAX_DELAY_MS)
    expect(budget.capacity).toBe(false)
  })

  test('gives upstream saturation its own eight-retry, 60s-cap budget', () => {
    const budget = getOpenAIRetryBudget(
      httpError(400, 'all replicas at capacity'),
      {},
    )
    expect(budget.maxRetries).toBe(DEFAULT_OPENAI_UPSTREAM_MAX_RETRIES)
    expect(DEFAULT_OPENAI_UPSTREAM_MAX_RETRIES).toBe(8)
    expect(budget.maxDelayMs).toBe(OPENAI_UPSTREAM_MAX_DELAY_MS)
    expect(budget.capacity).toBe(true)
    expect(
      getOpenAIRetryBudget(new OpenAIStreamTruncatedError('cut'), {}).capacity,
    ).toBe(true)
  })

  test('OPENAI_UPSTREAM_MAX_RETRIES tunes the capacity tier', () => {
    expect(
      getOpenAIRetryBudget(httpError(400, 'all replicas at capacity'), {
        OPENAI_UPSTREAM_MAX_RETRIES: '2',
      }).maxRetries,
    ).toBe(2)
    expect(
      getOpenAIRetryBudget(httpError(503, 'unavailable'), {
        OPENAI_UPSTREAM_MAX_RETRIES: '2',
      }).maxRetries,
    ).toBe(5)
  })

  test('treats a structured overload code as upstream saturation', () => {
    const budget = getOpenAIRetryBudget(
      httpError(400, 'boom', undefined, 'overloaded_error'),
      {},
    )
    expect(budget.capacity).toBe(true)
    expect(budget.maxRetries).toBe(DEFAULT_OPENAI_UPSTREAM_MAX_RETRIES)
  })

  test('an explicit OPENAI_MAX_RETRIES pins both tiers', () => {
    expect(
      getOpenAIRetryBudget(httpError(400, 'all replicas at capacity'), {
        OPENAI_MAX_RETRIES: '1',
        OPENAI_UPSTREAM_MAX_RETRIES: '9',
      }).maxRetries,
    ).toBe(1)
    expect(
      getOpenAIRetryBudget(httpError(503, 'unavailable'), {
        OPENAI_MAX_RETRIES: '4',
        CLAUDE_CODE_MAX_RETRIES: '9',
      }).maxRetries,
    ).toBe(4)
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

  test('classifies by structured error code when the message is generic', () => {
    expect(
      isRetryableOpenAIError(
        httpError(
          429,
          'You exceeded your current quota',
          undefined,
          'insufficient_quota',
        ),
      ),
    ).toBe(false)
    expect(
      isRetryableOpenAIError(
        httpError(429, 'Rate limit reached', undefined, 'rate_limit_exceeded'),
      ),
    ).toBe(true)
    expect(
      isRetryableOpenAIError(
        httpError(
          400,
          'An error occurred while processing your request.',
          undefined,
          'server_error',
        ),
      ),
    ).toBe(true)
    expect(
      isRetryableOpenAIError(
        httpError(400, 'Bad request', undefined, 'invalid_request_error'),
      ),
    ).toBe(false)
    expect(
      isRetryableOpenAIError(
        httpError(401, 'Unauthorized', undefined, 'server_error'),
      ),
    ).toBe(false)
    expect(
      isRetryableOpenAIError(
        httpError(403, 'forbidden', undefined, 'rate_limit_exceeded'),
      ),
    ).toBe(false)
  })

  test('retries a stream that ended before completion', () => {
    expect(isRetryableOpenAIError(new OpenAIStreamTruncatedError('cut'))).toBe(
      true,
    )
    expect(isUpstreamCapacityError(new OpenAIStreamTruncatedError('cut'))).toBe(
      true,
    )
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
  })

  test('parses an HTTP-date Retry-After against a fixed clock', () => {
    const now = new Date('2026-12-19T00:00:00.000Z')
    setSystemTime(now)
    try {
      const header = new Date(now.getTime() + 5_000).toUTCString()
      expect(
        getOpenAIRetryDelayMs(
          1,
          httpError(429, 'x', { 'retry-after': header }),
        ),
      ).toBe(5_000)
      expect(
        getOpenAIRetryAfterMs(
          httpError(429, 'x', {
            'retry-after': new Date(now.getTime() - 5_000).toUTCString(),
          }),
        ),
      ).toBe(0)
    } finally {
      setSystemTime()
    }
  })

  test('rejects malformed Retry-After values instead of parsing them as dates', () => {
    expect(
      getOpenAIRetryAfterMs(httpError(429, 'x', { 'retry-after': '-1' })),
    ).toBeNull()
    expect(
      getOpenAIRetryAfterMs(httpError(429, 'x', { 'retry-after': 'soon' })),
    ).toBeNull()
    const delay = getOpenAIRetryDelayMs(
      1,
      httpError(429, 'x', { 'retry-after': '-1' }),
    )
    expect(delay).toBeGreaterThanOrEqual(250)
    expect(delay).toBeLessThanOrEqual(500)
  })

  test('keeps a server-provided Retry-After instead of capping it', () => {
    expect(
      getOpenAIRetryDelayMs(1, httpError(429, 'x', { 'retry-after': '3600' })),
    ).toBe(3_600_000)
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

  test('uses the caller-provided backoff cap for the capacity tier', () => {
    const capped = getOpenAIRetryDelayMs(
      20,
      undefined,
      OPENAI_UPSTREAM_MAX_DELAY_MS,
    )
    expect(capped).toBeGreaterThanOrEqual(30_000)
    expect(capped).toBeLessThanOrEqual(60_000)
  })
})
