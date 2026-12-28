import { randomUUID } from 'node:crypto'
import type { NonNullableUsage } from '@ant/model-provider'
import type {
  SDKPermissionDenial,
  SDKResultMessage,
} from '../entrypoints/agentSdkTypes.js'
import type { QueryLimit } from '../core/query/limits.js'
import { getSessionId } from '../bootstrap/state.js'
import {
  getModelUsage,
  getTotalAPIDuration,
  getTotalCost,
} from '../cost-tracker.js'
import { getFastModeState } from '../utils/fastMode.js'
import type { Message } from '../types/message.js'
import { isResultSuccessful } from '../utils/queryHelpers.js'
import { SYNTHETIC_MESSAGES } from '../utils/messages.js'
import { getInMemoryErrors } from '../utils/log.js'

export type QueryResult =
  | {
      subtype: 'success'
      result: string
      is_error: boolean
      structured_output?: unknown
    }
  | {
      subtype:
        | 'error_during_execution'
        | 'error_max_turns'
        | QueryLimit['subtype']
      errors: string[]
      is_error: true
    }

export function buildSdkResult(
  turn: {
    startTime: number
    model: string
    fastMode: boolean | undefined
    usage: NonNullableUsage
    permissionDenials: SDKPermissionDenial[]
    turnCount: number
    stopReason: string | null
  },
  outcome: QueryResult,
): SDKResultMessage {
  return {
    type: 'result',
    ...outcome,
    duration_ms: Date.now() - turn.startTime,
    duration_api_ms: getTotalAPIDuration(),
    num_turns: turn.turnCount,
    stop_reason: turn.stopReason,
    session_id: getSessionId(),
    total_cost_usd: getTotalCost(),
    usage: turn.usage,
    modelUsage: getModelUsage(),
    permission_denials: turn.permissionDenials,
    fast_mode_state: getFastModeState(turn.model, turn.fastMode),
    uuid: randomUUID(),
  }
}

export function limitResult(limit: QueryLimit): QueryResult {
  return {
    subtype: limit.subtype,
    is_error: true,
    errors: [
      limit.subtype === 'error_max_budget_usd'
        ? `Reached maximum budget ($${limit.budget}). Increase the limit with --max-budget-usd or start a new session.`
        : `Failed to provide valid structured output after ${limit.retries} attempts`,
    ],
  }
}

export function finalResult(
  messages: readonly Message[],
  stopReason: string | null,
  structuredOutput: unknown,
  watermark: ReturnType<typeof getInMemoryErrors>[number] | undefined,
): QueryResult {
  // Hooks may emit progress after the actual response.
  const result = messages.findLast(
    message => message.type === 'assistant' || message.type === 'user',
  )
  const content = result?.message?.content
  const last = Array.isArray(content) ? content.at(-1) : undefined
  const resultType = result?.type ?? 'undefined'
  if (!isResultSuccessful(result, stopReason)) {
    // The bounded error log can rotate while streaming. An evicted
    // watermark intentionally falls back to the whole remaining buffer.
    const all = getInMemoryErrors()
    const start = watermark ? all.lastIndexOf(watermark) + 1 : 0
    const lastType = resultType === 'assistant' ? (last?.type ?? 'none') : 'n/a'
    return {
      subtype: 'error_during_execution',
      is_error: true,
      errors: [
        `[ede_diagnostic] result_type=${resultType} last_content_type=${lastType} stop_reason=${stopReason}`,
        ...all.slice(start).map(item => item.error),
      ],
    }
  }
  return {
    subtype: 'success',
    is_error: result.type === 'assistant' && Boolean(result.isApiErrorMessage),
    result:
      result.type === 'assistant' &&
      last?.type === 'text' &&
      !SYNTHETIC_MESSAGES.has(last.text)
        ? last.text
        : '',
    structured_output: structuredOutput,
  }
}
