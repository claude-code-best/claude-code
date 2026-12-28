/**
 * Retry helpers for the OpenAI-compatible request path.
 *
 * The Anthropic path retries through withRetry; the OpenAI path returns before
 * that generator and creates its client with maxRetries: 0, so a transient
 * 429/5xx or dropped connection currently fails the whole turn. These helpers
 * keep the retry policy for that path in one place.
 */

export const DEFAULT_OPENAI_MAX_RETRIES = 5
export const DEFAULT_OPENAI_UPSTREAM_MAX_RETRIES = 8
export const OPENAI_BASE_DELAY_MS = 500
export const OPENAI_MAX_DELAY_MS = 32_000
export const OPENAI_UPSTREAM_MAX_DELAY_MS = 60_000
// Longest Retry-After the retry loop will sleep through. A longer server ask
// ends the turn with the wait reported instead of retrying early.
export const OPENAI_MAX_RETRY_AFTER_MS = 5 * 60_000

// Gateway errors that arrive with a 4xx status (usually 400/404) for failures
// that are actually permanent; retrying them just burns the budget.
const PERMANENT_ERROR_PATTERNS = [
  /endpoint not found/i,
  /model not exist/i,
  /maximum context length/i,
  /invalid api key/i,
  /invalid_request_error/i,
  /insufficient_quota/i,
  /\bunauthorized\b/i,
]

// Some OpenAI-compatible gateways report upstream outages as a 400 with one of
// these messages instead of 5xx/429.
const TRANSIENT_MESSAGE_PATTERNS = [
  /service failure/i,
  /upstream request failed/i,
  /all replicas at capacity/i,
  /socket connection was closed/i,
  /connection (?:error|reset|closed)/i,
  /fetch failed/i,
  /\btimed? ?out\b/i,
  /\bterminated\b/i,
  /other side closed/i,
  /econnreset|epipe/i,
]

// Saturation of the upstream (gateway/backend capacity, dropped connections,
// streams cut off before completion) gets a longer budget than a plain
// transient failure.
const UPSTREAM_CAPACITY_PATTERNS = [
  /service failure/i,
  /upstream request failed/i,
  /all replicas at capacity/i,
  /\bat capacity\b/i,
  /socket connection was closed/i,
  /connection (?:error|reset|closed)/i,
  /fetch failed/i,
  /\btimed? ?out\b/i,
  /\bterminated\b/i,
  /other side closed/i,
  /econnreset|epipe/i,
]

// Structured error codes from the OpenAI SDK / Responses API. A 429 with
// `insufficient_quota` must not be retried even though the status says rate
// limit, and a stream failure whose code is `server_error` has no status to
// classify from, so the code is checked alongside the message.
const PERMANENT_ERROR_CODES = new Set([
  'insufficient_quota',
  'invalid_api_key',
  'model_not_found',
  'context_length_exceeded',
  'invalid_request_error',
  'content_policy_violation',
  'billing_hard_limit_reached',
  'account_deactivated',
])

const TRANSIENT_ERROR_CODES = new Set([
  'rate_limit_exceeded',
  'server_error',
  'service_unavailable',
  'overloaded',
  'overloaded_error',
  'timeout',
  'internal_error',
])

// Structured codes that mean the upstream is saturated, so the longer
// capacity budget applies even when the message text is generic.
const UPSTREAM_CAPACITY_CODES = new Set(['overloaded', 'overloaded_error'])

const HTTP_DATE_PATTERN =
  /^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d{2} (?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{4} \d{2}:\d{2}:\d{2} GMT$/

export class OpenAIStreamTruncatedError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'OpenAIStreamTruncatedError'
  }
}

function parseRetryLimit(raw: string | undefined): number | null {
  if (raw === undefined) return null
  const trimmed = raw.trim()
  if (!/^\d+$/.test(trimmed)) return null
  const parsed = Number.parseInt(trimmed, 10)
  return Number.isSafeInteger(parsed) ? parsed : null
}

export function getOpenAIMaxRetries(
  env: NodeJS.ProcessEnv = process.env,
): number {
  return (
    parseRetryLimit(env.OPENAI_MAX_RETRIES) ??
    parseRetryLimit(env.CLAUDE_CODE_MAX_RETRIES) ??
    DEFAULT_OPENAI_MAX_RETRIES
  )
}

export type OpenAIRetryBudget = {
  maxRetries: number
  maxDelayMs: number
  capacity: boolean
}

/**
 * Retry budget for one failure. Upstream saturation gets
 * OPENAI_UPSTREAM_MAX_RETRIES (default 8) and a 60s backoff cap; other
 * transient failures keep 5 retries and a 32s cap. An explicit
 * OPENAI_MAX_RETRIES pins the count for both tiers.
 */
export function getOpenAIRetryBudget(
  error: unknown,
  env: NodeJS.ProcessEnv = process.env,
): OpenAIRetryBudget {
  const capacity = isUpstreamCapacityError(error)
  const explicit = parseRetryLimit(env.OPENAI_MAX_RETRIES)
  if (explicit !== null) {
    return {
      maxRetries: explicit,
      maxDelayMs: capacity ? OPENAI_UPSTREAM_MAX_DELAY_MS : OPENAI_MAX_DELAY_MS,
      capacity,
    }
  }
  if (capacity) {
    return {
      maxRetries:
        parseRetryLimit(env.OPENAI_UPSTREAM_MAX_RETRIES) ??
        DEFAULT_OPENAI_UPSTREAM_MAX_RETRIES,
      maxDelayMs: OPENAI_UPSTREAM_MAX_DELAY_MS,
      capacity: true,
    }
  }
  return {
    maxRetries:
      parseRetryLimit(env.CLAUDE_CODE_MAX_RETRIES) ??
      DEFAULT_OPENAI_MAX_RETRIES,
    maxDelayMs: OPENAI_MAX_DELAY_MS,
    capacity: false,
  }
}

function errorName(error: Error): string {
  return error.name || ''
}

function errorStatus(error: unknown): number | undefined {
  const status = (error as { status?: unknown }).status
  return typeof status === 'number' ? status : undefined
}

function errorCode(error: unknown): string | undefined {
  const code = (error as { code?: unknown }).code
  return typeof code === 'string' ? code : undefined
}

export function isRetryableOpenAIError(error: unknown): boolean {
  if (!(error instanceof Error)) return false
  if (error instanceof OpenAIStreamTruncatedError) return true

  const name = errorName(error)
  if (name === 'AbortError' || name === 'APIUserAbortError') return false

  const code = errorCode(error)
  if (code !== undefined && PERMANENT_ERROR_CODES.has(code)) return false

  // Other 4xx responses are permanent even when the payload code claims a
  // transient failure; 400 falls through because gateways use it for the
  // upstream-outage messages below.
  const status = errorStatus(error)
  if (
    status !== undefined &&
    status >= 400 &&
    status < 500 &&
    status !== 400 &&
    status !== 408 &&
    status !== 409 &&
    status !== 429
  ) {
    return false
  }

  const message = error.message ?? ''
  if (PERMANENT_ERROR_PATTERNS.some(pattern => pattern.test(message))) {
    return false
  }

  if (code !== undefined && TRANSIENT_ERROR_CODES.has(code)) return true

  if (status === 408 || status === 409 || status === 429) return true
  if (status !== undefined && status >= 500) return true

  if (name === 'APIConnectionError' || name === 'APIConnectionTimeoutError') {
    return true
  }

  return TRANSIENT_MESSAGE_PATTERNS.some(pattern => pattern.test(message))
}

export function isUpstreamCapacityError(error: unknown): boolean {
  if (!(error instanceof Error)) return false
  if (error instanceof OpenAIStreamTruncatedError) return true

  const code = errorCode(error)
  if (code !== undefined) {
    if (PERMANENT_ERROR_CODES.has(code)) return false
    if (UPSTREAM_CAPACITY_CODES.has(code)) return true
  }
  const name = errorName(error)
  const message = error.message ?? ''
  if (PERMANENT_ERROR_PATTERNS.some(pattern => pattern.test(message))) {
    return false
  }
  if (name === 'APIConnectionError' || name === 'APIConnectionTimeoutError') {
    return true
  }
  return UPSTREAM_CAPACITY_PATTERNS.some(pattern => pattern.test(message))
}

function getHeader(error: unknown, name: string): string | null {
  const headers = (
    error as { headers?: { get?: (key: string) => string | null } }
  ).headers
  if (!headers || typeof headers.get !== 'function') return null
  return headers.get(name)
}

const SECONDS_PATTERN = /^\d+(?:\.\d+)?$/

export function getOpenAIRetryAfterMs(error: unknown): number | null {
  const retryAfterMs = getHeader(error, 'retry-after-ms')
  if (retryAfterMs) {
    const value = retryAfterMs.trim()
    if (SECONDS_PATTERN.test(value)) return Number.parseFloat(value)
  }

  const retryAfter = getHeader(error, 'retry-after')
  if (retryAfter) {
    const value = retryAfter.trim()
    if (SECONDS_PATTERN.test(value)) return Number.parseFloat(value) * 1000
    // Date.parse accepts strings that are not HTTP dates (a bare "-1" parses
    // in some runtimes), so only hand it a well-formed IMF-fixdate.
    if (HTTP_DATE_PATTERN.test(value)) {
      const dateMs = Date.parse(value)
      if (Number.isFinite(dateMs)) return Math.max(0, dateMs - Date.now())
    }
  }

  return null
}

export function getOpenAIRetryDelayMs(
  attempt: number,
  error?: unknown,
  maxDelayMs: number = OPENAI_MAX_DELAY_MS,
): number {
  const retryAfterMs = error ? getOpenAIRetryAfterMs(error) : null
  if (retryAfterMs !== null) return retryAfterMs

  const baseDelay = Math.min(
    OPENAI_BASE_DELAY_MS * 2 ** (attempt - 1),
    maxDelayMs,
  )
  return baseDelay * (0.5 + Math.random() * 0.5)
}

function annotateError(error: unknown, note: string): Error {
  const message = error instanceof Error ? error.message : String(error)
  const wrapped = new Error(`${message} (${note})`) as Error & {
    status?: number
    code?: string
    type?: string
    headers?: unknown
  }
  if (error instanceof Error) {
    wrapped.name = error.name
    const source = error as Error & {
      status?: number
      code?: string
      type?: string
      headers?: unknown
    }
    if (source.status !== undefined) wrapped.status = source.status
    if (source.code !== undefined) wrapped.code = source.code
    if (source.type !== undefined) wrapped.type = source.type
    if (source.headers !== undefined) wrapped.headers = source.headers
  }
  return wrapped
}

export function describeRetryExhaustion(
  error: unknown,
  attempts: number,
  elapsedMs: number,
): Error {
  return annotateError(
    error,
    `gave up after ${attempts} attempts over ${Math.max(0, Math.round(elapsedMs))}ms`,
  )
}

export function describeRetryAfterTooLong(
  error: unknown,
  retryAfterMs: number,
): Error {
  return annotateError(
    error,
    `server asked to wait ${Math.ceil(retryAfterMs / 1000)}s before retrying, over the ${Math.round(OPENAI_MAX_RETRY_AFTER_MS / 1000)}s limit`,
  )
}
