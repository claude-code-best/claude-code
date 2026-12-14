import { feature } from 'bun:bundle'
import type {
  BetaMessageDeltaUsage,
  BetaUsage,
} from '@anthropic-ai/sdk/resources/beta/messages/messages.mjs'
import type { NonNullableUsage } from '@ant/model-provider/types'

// message_start supplies the complete usage. Later events can omit cache
// details and speed. Cache editing adds a field absent from the SDK.
type UsageSnapshot = BetaMessageDeltaUsage &
  Partial<Pick<BetaUsage, 'cache_creation' | 'speed'>> & {
    cache_deleted_input_tokens?: number
  }

function positiveOrPrevious(
  value: number | null | undefined,
  previous: number,
) {
  return value != null && value > 0 ? value : previous
}

/** Events within one message contain cumulative counts. Some providers send
 * zero input counts in a delta after reporting them at message_start. */
export function updateUsage(
  usage: Readonly<NonNullableUsage>,
  partUsage: UsageSnapshot | undefined,
): NonNullableUsage {
  if (!partUsage) return { ...usage }

  return {
    input_tokens: positiveOrPrevious(
      partUsage.input_tokens,
      usage.input_tokens,
    ),
    cache_creation_input_tokens: positiveOrPrevious(
      partUsage.cache_creation_input_tokens,
      usage.cache_creation_input_tokens,
    ),
    cache_read_input_tokens: positiveOrPrevious(
      partUsage.cache_read_input_tokens,
      usage.cache_read_input_tokens,
    ),
    output_tokens: partUsage.output_tokens ?? usage.output_tokens,
    server_tool_use: {
      web_search_requests:
        partUsage.server_tool_use?.web_search_requests ??
        usage.server_tool_use.web_search_requests,
      web_fetch_requests:
        partUsage.server_tool_use?.web_fetch_requests ??
        usage.server_tool_use.web_fetch_requests,
    },
    service_tier: usage.service_tier,
    cache_creation: {
      ephemeral_1h_input_tokens:
        partUsage.cache_creation?.ephemeral_1h_input_tokens ??
        usage.cache_creation.ephemeral_1h_input_tokens,
      ephemeral_5m_input_tokens:
        partUsage.cache_creation?.ephemeral_5m_input_tokens ??
        usage.cache_creation.ephemeral_5m_input_tokens,
    },
    // Keep the cache editing field out of builds with the feature disabled.
    ...(feature('CACHED_MICROCOMPACT')
      ? {
          cache_deleted_input_tokens: positiveOrPrevious(
            partUsage.cache_deleted_input_tokens,
            usage.cache_deleted_input_tokens ?? 0,
          ),
        }
      : {}),
    inference_geo: usage.inference_geo,
    iterations: partUsage.iterations ?? usage.iterations,
    speed: partUsage.speed ?? usage.speed,
  }
}

/**
 * Accumulates usage from one message into a total usage object.
 * Used to track cumulative usage across multiple assistant turns.
 */
export function accumulateUsage(
  totalUsage: Readonly<NonNullableUsage>,
  messageUsage: Readonly<NonNullableUsage>,
): NonNullableUsage {
  return {
    input_tokens: totalUsage.input_tokens + messageUsage.input_tokens,
    cache_creation_input_tokens:
      totalUsage.cache_creation_input_tokens +
      messageUsage.cache_creation_input_tokens,
    cache_read_input_tokens:
      totalUsage.cache_read_input_tokens + messageUsage.cache_read_input_tokens,
    output_tokens: totalUsage.output_tokens + messageUsage.output_tokens,
    server_tool_use: {
      web_search_requests:
        totalUsage.server_tool_use.web_search_requests +
        messageUsage.server_tool_use.web_search_requests,
      web_fetch_requests:
        totalUsage.server_tool_use.web_fetch_requests +
        messageUsage.server_tool_use.web_fetch_requests,
    },
    service_tier: messageUsage.service_tier, // Use the most recent service tier
    cache_creation: {
      ephemeral_1h_input_tokens:
        totalUsage.cache_creation.ephemeral_1h_input_tokens +
        messageUsage.cache_creation.ephemeral_1h_input_tokens,
      ephemeral_5m_input_tokens:
        totalUsage.cache_creation.ephemeral_5m_input_tokens +
        messageUsage.cache_creation.ephemeral_5m_input_tokens,
    },
    ...(feature('CACHED_MICROCOMPACT')
      ? {
          cache_deleted_input_tokens:
            (totalUsage.cache_deleted_input_tokens ?? 0) +
            (messageUsage.cache_deleted_input_tokens ?? 0),
        }
      : {}),
    inference_geo: messageUsage.inference_geo, // Use the most recent
    iterations: messageUsage.iterations, // Use the most recent
    speed: messageUsage.speed, // Use the most recent
  }
}
