import type { BetaMessageStreamParams } from '@anthropic-ai/sdk/resources/beta/messages/messages.mjs'
import type { ContentBlockParam } from '@anthropic-ai/sdk/resources/index.mjs'
import type {
  AssistantMessage,
  Message,
  MessageContent,
  UserMessage,
} from '@ant/model-provider/types'

/** Track each conversation independently, including after rollback. */
export function getPreviousRequestIdFromMessages(
  messages: readonly Message[],
): string | undefined {
  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i]!
    if (
      msg.type === 'assistant' &&
      typeof msg.requestId === 'string' &&
      msg.requestId
    ) {
      return msg.requestId
    }
  }
  return undefined
}

function isMedia(block: { type: string }): boolean {
  return block.type === 'image' || block.type === 'document'
}

// Response content arrays cannot contain image, document or tool_result.
function canContainMedia(
  content: MessageContent | undefined,
): content is ContentBlockParam[] {
  return (
    Array.isArray(content) &&
    content.some(block => isMedia(block) || block.type === 'tool_result')
  )
}

/** Remove media from the oldest messages first. Within each message process
 * tool results before top-level media, preserving the existing request order.
 * Keep unmodified messages and their contents shared with conversation history.
 */
export function stripExcessMediaItems(
  messages: (UserMessage | AssistantMessage)[],
  limit: number,
): (UserMessage | AssistantMessage)[] {
  let toRemove = -limit
  for (const { message } of messages) {
    if (!Array.isArray(message.content)) continue
    for (const block of message.content) {
      if (isMedia(block)) toRemove++
      if (block.type === 'tool_result' && Array.isArray(block.content)) {
        for (const nested of block.content) {
          if (isMedia(nested)) toRemove++
        }
      }
    }
  }
  if (toRemove <= 0) return messages

  function keepBlock(block: { type: string }): boolean {
    if (toRemove <= 0 || !isMedia(block)) return true
    toRemove--
    return false
  }

  return messages.map(msg => {
    const { content } = msg.message
    if (toRemove <= 0 || !canContainMedia(content)) return msg

    const before = toRemove
    const stripped = content
      .map(block => {
        if (
          toRemove <= 0 ||
          block.type !== 'tool_result' ||
          !Array.isArray(block.content)
        )
          return block
        const filtered = block.content.filter(keepBlock)
        return filtered.length === block.content.length
          ? block
          : { ...block, content: filtered }
      })
      .filter(keepBlock)

    return before === toRemove
      ? msg
      : { ...msg, message: { ...msg.message, content: stripped } }
  })
}

// Non-streaming requests have a 10min max per the docs:
// https://platform.claude.com/docs/en/api/errors#long-requests
// The SDK's 21333-token cap is derived from 10min × 128k tokens/hour, but we
// bypass it by setting a client-level timeout, so we can cap higher.
export const MAX_NON_STREAMING_TOKENS = 64_000

/**
 * Adjusts thinking budget when max_tokens is capped for non-streaming fallback.
 * Ensures the API constraint: max_tokens > thinking.budget_tokens
 *
 * @param params - The parameters that will be sent to the API
 * @param maxTokensCap - The maximum allowed tokens (MAX_NON_STREAMING_TOKENS)
 * @returns Adjusted parameters with thinking budget capped if needed
 */
export function adjustParamsForNonStreaming<
  T extends {
    max_tokens: number
    thinking?: BetaMessageStreamParams['thinking']
  },
>(params: T, maxTokensCap: number): T {
  const cappedMaxTokens = Math.min(params.max_tokens, maxTokensCap)

  // Adjust thinking budget if it would exceed capped max_tokens
  // to maintain the constraint: max_tokens > thinking.budget_tokens
  const adjustedParams = { ...params }
  if (
    adjustedParams.thinking?.type === 'enabled' &&
    adjustedParams.thinking.budget_tokens
  ) {
    adjustedParams.thinking = {
      ...adjustedParams.thinking,
      budget_tokens: Math.min(
        adjustedParams.thinking.budget_tokens,
        cappedMaxTokens - 1, // Must be at least 1 less than max_tokens
      ),
    }
  }

  return {
    ...adjustedParams,
    max_tokens: cappedMaxTokens,
  }
}
