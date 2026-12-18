/**
 * Retry helpers for the OpenAI-compatible request path.
 *
 * The Anthropic path retries through withRetry; the OpenAI path returns before
 * that generator and creates its client with maxRetries: 0, so a transient
 * 429/5xx or dropped connection currently fails the whole turn. These helpers
 * keep the retry policy for that path in one place.
 */

export const DEFAULT_OPENAI_MAX_RETRIES = 5
export const OPENAI_BASE_DELAY_MS = 500
const OPENAI_MAX_DELAY_MS = 32_000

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

export function getOpenAIMaxRetries(
  env: NodeJS.ProcessEnv = process.env,
): number {
  const raw = env.OPENAI_MAX_RETRIES ?? env.CLAUDE_CODE_MAX_RETRIES
  if (raw !== undefined) {
    const parsed = Number.parseInt(raw, 10)
    if (Number.isFinite(parsed) && parsed >= 0) return parsed
  }
  return DEFAULT_OPENAI_MAX_RETRIES
}

function errorName(error: Error): string {
  return error.name || ''
}

function errorStatus(error: unknown): number | undefined {
  const status = (error as { status?: unknown }).status
  return typeof status === 'number' ? status : undefined
}

export function isRetryableOpenAIError(error: unknown): boolean {
  if (!(error instanceof Error)) return false

  const name = errorName(error)
  if (name === 'AbortError' || name === 'APIUserAbortError') return false

  const message = error.message ?? ''
  if (PERMANENT_ERROR_PATTERNS.some(pattern => pattern.test(message))) {
    return false
  }

  const status = errorStatus(error)
  if (status === 408 || status === 409 || status === 429) return true
  if (status !== undefined && status >= 500) return true
  // Other 4xx responses are permanent; 400 falls through because gateways use
  // it for the upstream-outage messages below.
  if (status !== undefined && status >= 400 && status < 500 && status !== 400) {
    return false
  }

  if (name === 'APIConnectionError' || name === 'APIConnectionTimeoutError') {
    return true
  }

  return TRANSIENT_MESSAGE_PATTERNS.some(pattern => pattern.test(message))
}

function getHeader(error: unknown, name: string): string | null {
  const headers = (
    error as { headers?: { get?: (key: string) => string | null } }
  ).headers
  if (!headers || typeof headers.get !== 'function') return null
  return headers.get(name)
}

export function getOpenAIRetryAfterMs(error: unknown): number | null {
  const retryAfterMs = getHeader(error, 'retry-after-ms')
  if (retryAfterMs) {
    const parsed = Number.parseFloat(retryAfterMs)
    if (Number.isFinite(parsed) && parsed >= 0) return parsed
  }

  const retryAfter = getHeader(error, 'retry-after')
  if (retryAfter) {
    const seconds = Number.parseFloat(retryAfter)
    if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000
    const dateMs = Date.parse(retryAfter)
    if (Number.isFinite(dateMs)) return Math.max(0, dateMs - Date.now())
  }

  return null
}

export function getOpenAIRetryDelayMs(
  attempt: number,
  error?: unknown,
  maxDelayMs: number = OPENAI_MAX_DELAY_MS,
): number {
  const retryAfterMs = error ? getOpenAIRetryAfterMs(error) : null
  if (retryAfterMs !== null) return Math.min(retryAfterMs, maxDelayMs)

  const baseDelay = Math.min(
    OPENAI_BASE_DELAY_MS * 2 ** (attempt - 1),
    maxDelayMs,
  )
  return baseDelay * (0.5 + Math.random() * 0.5)
}
