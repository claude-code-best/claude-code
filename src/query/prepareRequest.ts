import { feature } from 'bun:bundle'
import type { Terminal } from '../core/query/transitions.js'
import { remainingAfterCompact } from '../core/query/turnPolicy.js'
import { contextCollapse, reactiveCompact } from './recovery.js'
import type {
  PreparedRequest,
  QueryRuntime,
  QueryStep,
  TurnState,
} from './types.js'
import {
  getMessagesAfterCompactBoundary,
  createAssistantAPIErrorMessage,
} from '../utils/messages.js'
import {
  finalContextTokensFromLastResponse,
  tokenCountWithEstimation,
} from '../utils/tokens.js'
import { PROMPT_TOO_LONG_ERROR_MESSAGE } from '../services/api/errors.js'
import { appendSystemContext } from '../utils/api.js'
import { asSystemPrompt } from '../utils/systemPromptType.js'
import { forModelRequest } from '../application/query/messageProjection.js'
import {
  calculateTokenWarningState,
  estimateMaxTurnGrowth,
  getEffectiveContextWindowSize,
  isAutoCompactEnabled,
} from '../services/compact/autoCompact.js'
import { buildPostCompactMessages } from '../services/compact/compact.js'
import {
  logEvent,
  type AnalyticsMetadata_I_VERIFIED_THIS_IS_NOT_CODE_OR_FILEPATHS,
} from 'src/services/analytics/index.js'
import { logError } from '../utils/log.js'
import { headlessProfilerCheckpoint } from '../utils/headlessProfiler.js'
import { queryCheckpoint } from '../utils/queryProfiler.js'
import { applyToolResultBudget } from '../utils/toolResultStorage.js'
import { recordContentReplacement } from '../utils/sessionStorage.js'
const snipModule = feature('HISTORY_SNIP')
  ? (require('../services/compact/snipCompact.js') as typeof import('../services/compact/snipCompact.js'))
  : null

/** Budget replacements, snip, microcompact and collapse must run in that order. */
export async function* prepareRequest(
  { params, deps }: QueryRuntime,
  state: TurnState,
): QueryStep<PreparedRequest | Terminal> {
  const { querySource, systemPrompt, userContext, systemContext } = params
  let { messages, toolUseContext, tracking, taskBudgetRemaining } = state
  yield { type: 'stream_request_start' }

  queryCheckpoint('query_fn_entry')

  // Record query start for headless latency tracking (skip for subagents)
  if (!toolUseContext.agentId) {
    headlessProfilerCheckpoint('query_started')
  }

  // Initialize or increment query chain tracking
  const queryTracking = toolUseContext.queryTracking
    ? {
        chainId: toolUseContext.queryTracking.chainId,
        depth: toolUseContext.queryTracking.depth + 1,
      }
    : {
        chainId: deps.uuid(),
        depth: 0,
      }

  const queryChainIdForAnalytics =
    queryTracking.chainId as AnalyticsMetadata_I_VERIFIED_THIS_IS_NOT_CODE_OR_FILEPATHS

  toolUseContext = {
    ...toolUseContext,
    queryTracking,
  }

  let messagesForQuery = forModelRequest(
    getMessagesAfterCompactBoundary(messages),
  )
  // Enforce per-message budget on aggregate tool result size. Runs BEFORE
  // microcompact — cached MC operates purely by tool_use_id (never inspects
  // content), so content replacement is invisible to it and the two compose
  // cleanly. No-ops when contentReplacementState is undefined (feature off).
  // Persist only for querySources that read records back on resume: agentId
  // routes to sidechain file (AgentTool resume) or session file (/resume).
  // Ephemeral runForkedAgent callers (agent_summary etc.) don't persist.
  const persistReplacements =
    querySource.startsWith('agent:') ||
    querySource.startsWith('repl_main_thread')
  messagesForQuery = await applyToolResultBudget(
    messagesForQuery,
    toolUseContext.contentReplacementState,
    persistReplacements
      ? records =>
          void recordContentReplacement(records, toolUseContext.agentId).catch(
            logError,
          )
      : undefined,
    new Set(
      toolUseContext.options.tools
        .filter(t => !Number.isFinite(t.maxResultSizeChars))
        .map(t => t.name),
    ),
  )

  // Apply snip before microcompact (both may run — they are not mutually exclusive).
  // snipTokensFreed is plumbed to autocompact so its threshold check reflects
  // what snip removed; tokenCountWithEstimation alone can't see it (reads usage
  // from the protected-tail assistant, which survives snip unchanged).
  let snipTokensFreed = 0
  if (snipModule) {
    queryCheckpoint('query_snip_start')
    const snipResult = snipModule.snipCompactIfNeeded(messagesForQuery)
    messagesForQuery = snipResult.messages
    snipTokensFreed = snipResult.tokensFreed
    if (snipResult.boundaryMessage) {
      yield snipResult.boundaryMessage
    }
    queryCheckpoint('query_snip_end')
  }

  // Apply microcompact before autocompact
  queryCheckpoint('query_microcompact_start')
  const microcompactResult = await deps.microcompact(
    messagesForQuery,
    toolUseContext,
    querySource,
  )
  messagesForQuery = microcompactResult.messages
  // Release original strings from contentReplacementState.replacements for
  // tool results whose content was replaced with the cleared message.
  if (microcompactResult.clearedToolUseIds?.length) {
    const replacements = toolUseContext?.contentReplacementState?.replacements
    if (replacements) {
      for (const id of microcompactResult.clearedToolUseIds) {
        replacements.delete(id)
      }
    }
  }
  // For cached microcompact (cache editing), defer boundary message until after
  // the API response so we can use actual cache_deleted_input_tokens.
  // Gated behind feature() so the string is eliminated from external builds.
  const pendingCacheEdits = feature('CACHED_MICROCOMPACT')
    ? microcompactResult.compactionInfo?.pendingCacheEdits
    : undefined
  queryCheckpoint('query_microcompact_end')

  // Project the collapsed context view and maybe commit more collapses.
  // Runs BEFORE autocompact so that if collapse gets us under the
  // autocompact threshold, autocompact is a no-op and we keep granular
  // context instead of a single summary.
  //
  // Nothing is yielded — the collapsed view is a read-time projection
  // over the REPL's full history. Summary messages live in the collapse
  // store, not the REPL array. This is what makes collapses persist
  // across turns: projectView() replays the commit log on every entry.
  // Within a turn, the view flows forward via state.messages at the
  // continue site (query.ts:1192), and the next projectView() no-ops

  if (contextCollapse) {
    const collapseResult = await contextCollapse.applyCollapsesIfNeeded(
      messagesForQuery,
      toolUseContext,
      querySource,
    )
    messagesForQuery = collapseResult.messages
  }
  const fullSystemPrompt = asSystemPrompt(
    appendSystemContext(systemPrompt, systemContext),
  )

  queryCheckpoint('query_autocompact_start')
  const { compactionResult, consecutiveFailures } = await deps.autocompact(
    messagesForQuery,
    toolUseContext,
    {
      systemPrompt,
      userContext,
      systemContext,
      toolUseContext,
      forkContextMessages: messagesForQuery,
    },
    querySource,
    tracking,
    snipTokensFreed,
  )
  queryCheckpoint('query_autocompact_end')

  if (compactionResult) {
    const {
      preCompactTokenCount,
      postCompactTokenCount,
      truePostCompactTokenCount,
      compactionUsage,
    } = compactionResult

    logEvent('tengu_auto_compact_succeeded', {
      originalMessageCount: messages.length,
      compactedMessageCount:
        compactionResult.summaryMessages.length +
        compactionResult.attachments.length +
        compactionResult.hookResults.length,
      preCompactTokenCount,
      postCompactTokenCount,
      truePostCompactTokenCount,
      compactionInputTokens: compactionUsage?.input_tokens,
      compactionOutputTokens: compactionUsage?.output_tokens,
      compactionCacheReadTokens: compactionUsage?.cache_read_input_tokens ?? 0,
      compactionCacheCreationTokens:
        compactionUsage?.cache_creation_input_tokens ?? 0,
      compactionTotalTokens: compactionUsage
        ? compactionUsage.input_tokens +
          (compactionUsage.cache_creation_input_tokens ?? 0) +
          (compactionUsage.cache_read_input_tokens ?? 0) +
          compactionUsage.output_tokens
        : 0,

      queryChainId: queryChainIdForAnalytics,
      queryDepth: queryTracking.depth,
    })

    // task_budget: capture pre-compact final context window before
    // messagesForQuery is replaced with postCompactMessages below.
    // iterations[-1] is the authoritative final window (post server tool
    // loops); see #304930.
    if (params.taskBudget) {
      const preCompactContext =
        finalContextTokensFromLastResponse(messagesForQuery)

      taskBudgetRemaining = remainingAfterCompact(
        params.taskBudget.total,
        taskBudgetRemaining,
        preCompactContext,
      )
    }

    // Reset on every compact so turnCounter/turnId reflect the MOST RECENT
    // compact. recompactionInfo (autoCompact.ts:190) already captured the
    // old values for turnsSincePreviousCompact/previousCompactTurnId before
    // the call, so this reset doesn't lose those.
    tracking = {
      compacted: true,
      turnId: deps.uuid(),
      turnCounter: 0,
      consecutiveFailures: 0,
    }

    const postCompactMessages = buildPostCompactMessages(compactionResult)

    for (const message of postCompactMessages) {
      yield message
    }

    // Continue on with the current query call using the post compact messages
    messagesForQuery = postCompactMessages
  } else if (consecutiveFailures !== undefined) {
    // Autocompact failed — propagate failure count so the circuit breaker
    // can stop retrying on the next iteration.
    tracking = {
      ...(tracking ?? { compacted: false, turnId: '', turnCounter: 0 }),
      consecutiveFailures,
    }
  }

  //TODO: no need to set toolUseContext.messages during set-up since it is updated here
  toolUseContext = {
    ...toolUseContext,
    messages: messagesForQuery,
  }

  // A compacted window has stale usage. The compact and memory agents
  // must run even when the parent context is full. Reactive recovery
  // needs the provider's error, so it also bypasses the synthetic limit.
  const mediaRecoveryEnabled =
    reactiveCompact?.isReactiveCompactEnabled() ?? false
  const autoCompact = !compactionResult && isAutoCompactEnabled()
  const recoversOverflow =
    autoCompact &&
    (mediaRecoveryEnabled || contextCollapse?.isContextCollapseEnabled())
  if (
    !compactionResult &&
    querySource !== 'compact' &&
    querySource !== 'session_memory' &&
    !recoversOverflow
  ) {
    const { isAtBlockingLimit } = calculateTokenWarningState(
      tokenCountWithEstimation(messagesForQuery) - snipTokensFreed,
      toolUseContext.options.mainLoopModel,
    )
    if (isAtBlockingLimit) {
      yield createAssistantAPIErrorMessage({
        content: PROMPT_TOO_LONG_ERROR_MESSAGE,
        error: 'invalid_request',
      })
      return { reason: 'blocking_limit' }
    }
  }

  // Predictive autocompact: estimate if this turn's growth will push
  // us past the context window. Uses effectiveContextWindow directly
  // (without the autocompact buffer) to avoid double-reserving with
  // getAutoCompactThreshold which already subtracts buffer.

  if (autoCompact) {
    const model = toolUseContext.options.mainLoopModel
    const currentTokens =
      tokenCountWithEstimation(messagesForQuery) - snipTokensFreed
    const estimatedGrowth = estimateMaxTurnGrowth(model)
    const predictiveThreshold =
      getEffectiveContextWindowSize(model) - estimatedGrowth
    if (currentTokens > predictiveThreshold) {
      const predictiveResult = await deps.autocompact(
        messagesForQuery,
        toolUseContext,
        {
          systemPrompt,
          userContext,
          systemContext,
          toolUseContext,
          forkContextMessages: messagesForQuery,
        },
        querySource,
        tracking,
        snipTokensFreed,
      )
      if (predictiveResult.compactionResult) {
        messagesForQuery = buildPostCompactMessages(
          predictiveResult.compactionResult,
        )
        tracking = tracking
          ? {
              ...tracking,
              compacted: true,
              consecutiveFailures: predictiveResult.consecutiveFailures ?? 0,
            }
          : tracking
      }
    }
  }

  return {
    ...state,
    messages: messagesForQuery,
    toolUseContext,
    tracking,
    taskBudgetRemaining,
    queryTracking,
    fullSystemPrompt,
    pendingCacheEdits,
    mediaRecoveryEnabled,
  }
}
