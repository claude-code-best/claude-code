import { feature } from 'bun:bundle'
import type { Terminal } from '../core/query/transitions.js'
import {
  advanceTurn,
  decideOutputRetry,
  remainingAfterCompact,
  type TurnEvent,
} from '../core/query/turnPolicy.js'
import type { AssistantMessage, Message } from '../types/message.js'
import type {
  PreparedRequest,
  QueryRuntime,
  QueryStep,
  TurnState,
} from './types.js'
import { contextCollapse, reactiveCompact } from './recovery.js'
import { buildPostCompactMessages } from '../services/compact/compact.js'
import { finalContextTokensFromLastResponse } from '../utils/tokens.js'
import { createUserMessage } from '../utils/messages.js'
import { isPromptTooLongMessage } from '../services/api/errors.js'
import { logForDebugging } from '../utils/debug.js'
import type { BudgetTracker } from './tokenBudget.js'
import {
  logEvent,
  type AnalyticsMetadata_I_VERIFIED_THIS_IS_NOT_CODE_OR_FILEPATHS,
} from 'src/services/analytics/index.js'
import { ESCALATED_MAX_TOKENS } from '../utils/context.js'
import { getFeatureValue_CACHED_MAY_BE_STALE } from '../services/analytics/growthbook.js'
import { executeStopFailureHooks } from '../utils/hooks.js'
import { handleStopHooks } from './stopHooks.js'
import {
  getCurrentTurnTokenBudget,
  getTurnOutputTokens,
  incrementBudgetContinuationCount,
} from '../bootstrap/state.js'
import { checkTokenBudget } from './tokenBudget.js'

/**
 * Resolve a response without tool calls. A withheld provider failure must be
 * retried or surfaced before any stop hook is allowed to append more input.
 */
export async function* finishTurn(
  { params }: QueryRuntime,
  request: PreparedRequest,
  assistantMessages: AssistantMessage[],
  budgetTracker: BudgetTracker | null,
): QueryStep<TurnState | Terminal> {
  const { systemPrompt, userContext, systemContext, querySource } = params
  const {
    messages: messagesForQuery,
    toolUseContext,
    tracking,
    progress,
    mediaRecoveryEnabled,
    queryTracking,
    taskBudgetRemaining,
  } = request
  const { hasAttemptedReactiveCompact, stopHookActive } = progress
  const queryChainIdForAnalytics =
    queryTracking.chainId as AnalyticsMetadata_I_VERIFIED_THIS_IS_NOT_CODE_OR_FILEPATHS

  function retry(event: TurnEvent, messages: Message[]): TurnState {
    return {
      messages,
      toolUseContext,
      tracking:
        event.reason === 'reactive_compact_retry' ? undefined : tracking,
      taskBudgetRemaining,
      progress: advanceTurn(progress, event),
    }
  }

  const lastMessage = assistantMessages.at(-1)
  const overflow = lastMessage && isPromptTooLongMessage(lastMessage)
  const oversizedMedia =
    lastMessage &&
    mediaRecoveryEnabled &&
    reactiveCompact?.isWithheldMediaSizeError(lastMessage)
  if (
    overflow &&
    contextCollapse &&
    progress.transition?.reason !== 'collapse_drain_retry'
  ) {
    const drained = contextCollapse.recoverFromOverflow(
      messagesForQuery,
      querySource,
    )
    if (drained.committed > 0) {
      return retry(
        { reason: 'collapse_drain_retry', committed: drained.committed },
        drained.messages,
      )
    }
  }
  if (
    lastMessage &&
    (overflow || oversizedMedia) &&
    (reactiveCompact || contextCollapse)
  ) {
    const compacted = await reactiveCompact?.tryReactiveCompact({
      hasAttempted: hasAttemptedReactiveCompact,
      querySource,
      aborted: toolUseContext.abortController.signal.aborted,
      messages: messagesForQuery,
      cacheSafeParams: {
        systemPrompt,
        userContext,
        systemContext,
        toolUseContext,
        forkContextMessages: messagesForQuery,
      },
    })
    if (compacted) {
      const next = retry(
        { reason: 'reactive_compact_retry' },
        buildPostCompactMessages(compacted),
      )
      if (params.taskBudget) {
        next.taskBudgetRemaining = remainingAfterCompact(
          params.taskBudget.total,
          taskBudgetRemaining,
          finalContextTokensFromLastResponse(messagesForQuery),
        )
      }
      yield* next.messages
      return next
    }
    yield lastMessage
    void executeStopFailureHooks(lastMessage, toolUseContext)
    return { reason: oversizedMedia ? 'image_error' : 'prompt_too_long' }
  }

  if (lastMessage?.apiError === 'max_output_tokens') {
    const decision = decideOutputRetry(
      progress,
      getFeatureValue_CACHED_MAY_BE_STALE('tengu_otk_slot_v1', false) &&
        !process.env.CLAUDE_CODE_MAX_OUTPUT_TOKENS,
    )
    if (decision?.reason === 'max_output_tokens_escalate') {
      logEvent('tengu_max_tokens_escalate', {
        escalatedTo: ESCALATED_MAX_TOKENS,
      })
      return retry(
        { ...decision, limit: ESCALATED_MAX_TOKENS },
        messagesForQuery,
      )
    }
    if (decision?.reason === 'max_output_tokens_recovery') {
      const recoveryMessage = createUserMessage({
        content:
          `Output token limit hit. Resume directly — no apology, no recap of what you were doing. ` +
          `Pick up mid-thought if that is where the cut happened. Break remaining work into smaller pieces.`,
        isMeta: true,
      })

      return retry(
        decision,
        messagesForQuery.concat(assistantMessages, recoveryMessage),
      )
    }
    yield lastMessage
  }

  // Skip stop hooks when the last message is an API error (rate limit,
  // prompt-too-long, auth failure, etc.). The model never produced a
  // real response — hooks evaluating it create a death spiral:
  // error → hook blocking → retry → error → …
  if (lastMessage?.isApiErrorMessage) {
    void executeStopFailureHooks(lastMessage, toolUseContext)
    return {
      reason: 'model_error',
      error: lastMessage.error ?? lastMessage.apiError ?? 'api_error',
    }
  }

  const stopHookResult = yield* handleStopHooks(
    messagesForQuery,
    assistantMessages,
    systemPrompt,
    userContext,
    systemContext,
    toolUseContext,
    querySource,
    stopHookActive,
  )

  if (stopHookResult.preventContinuation) {
    return { reason: 'stop_hook_prevented' }
  }

  if (stopHookResult.blockingErrors.length > 0) {
    return retry(
      { reason: 'stop_hook_blocking' },
      messagesForQuery.concat(assistantMessages, stopHookResult.blockingErrors),
    )
  }

  if (feature('TOKEN_BUDGET')) {
    if (budgetTracker) {
      const decision = checkTokenBudget(
        budgetTracker,
        toolUseContext.agentId,
        getCurrentTurnTokenBudget(),
        getTurnOutputTokens(),
      )

      if (decision.action === 'continue') {
        incrementBudgetContinuationCount()
        logForDebugging(
          `Token budget continuation #${decision.continuationCount}: ${decision.pct}% (${decision.turnTokens.toLocaleString()} / ${decision.budget.toLocaleString()})`,
        )

        return retry(
          { reason: 'token_budget_continuation' },
          messagesForQuery.concat(
            assistantMessages,
            createUserMessage({ content: decision.nudgeMessage, isMeta: true }),
          ),
        )
      }
      if (decision.completionEvent) {
        if (decision.completionEvent.diminishingReturns) {
          logForDebugging(
            `Token budget early stop: diminishing returns at ${decision.completionEvent.pct}%`,
          )
        }
        logEvent('tengu_token_budget_completed', {
          ...decision.completionEvent,
          queryChainId: queryChainIdForAnalytics,
          queryDepth: queryTracking.depth,
        })
      }
    }
  }
  return { reason: 'completed' }
}
