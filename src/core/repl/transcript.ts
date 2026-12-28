/** Keep the deferred and fullscreen buffers bounded during long sessions. */
export function recentMessages<T>(messages: T[]): T[] {
  return messages.length > 500 ? messages.slice(-500) : messages
}

type TranscriptItem = {
  readonly type: string
  readonly data?: unknown
  readonly parentToolUseID?: unknown
}

export function progressType(message: TranscriptItem): string | undefined {
  if (message.type !== 'progress') return
  const data = message.data
  if (
    data &&
    typeof data === 'object' &&
    'type' in data &&
    typeof data.type === 'string'
  ) {
    return data.type
  }
}

/**
 * Replace only ephemeral ticks within the trailing run of progress. A real
 * message ends that run. Agent, hook and skill progress form a history.
 */
export function appendTranscript<T extends TranscriptItem>(
  previous: readonly T[],
  incoming: T,
  isEphemeral: (kind: string) => boolean,
): T[] {
  const kind = progressType(incoming)
  if (kind && isEphemeral(kind)) {
    for (let i = previous.length - 1; i >= 0; i--) {
      const candidate = previous[i]
      if (candidate?.type !== 'progress') break
      if (
        candidate.parentToolUseID === incoming.parentToolUseID &&
        progressType(candidate) === kind
      ) {
        const next = previous.slice()
        next[i] = incoming
        return next
      }
    }
  }
  return [...previous, incoming]
}

const networkErrors = [
  'connection error',
  'fetch failed',
  'network error',
  'enotfound',
  'econnreset',
  'etimedout',
]

export function isConnectivityFailure(text: string): boolean {
  const normalized = text.toLowerCase()
  return networkErrors.some(error => normalized.includes(error))
}

/** Legacy pipe frames can contain raw strings mixed with API content blocks. */
export function relayText(content: unknown): string {
  if (typeof content === 'string') return content.trim()
  if (!Array.isArray(content)) return ''
  const parts: string[] = []
  for (const block of content as readonly unknown[]) {
    if (typeof block === 'string') {
      parts.push(block)
    } else if (
      block &&
      typeof block === 'object' &&
      'type' in block &&
      block.type === 'text' &&
      'text' in block &&
      typeof block.text === 'string' &&
      block.text
    ) {
      parts.push(block.text)
    }
  }
  return parts.join('\n').trim()
}
