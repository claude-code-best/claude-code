import { feature } from 'bun:bundle'
import type { Terminal } from '../core/query/transitions.js'
import { advanceTurn, exceededTurnLimit } from '../core/query/turnPolicy.js'
import type { TurnQueue } from '../application/query/turnQueue.js'
import { projectToolSummary } from '../application/query/messageProjection.js'
import type {
  PreparedRequest,
  QueryRuntime,
  QueryStep,
  TurnState,
  ModelResponse,
} from './types.js'
import { finishInterruption } from './toolMessages.js'
import {
  createToolUseSummaryMessage,
  normalizeMessagesForAPI,
} from '../utils/messages.js'
import type { ToolUseSummaryMessage } from '../types/message.js'
import type { MemoryPrefetch } from '../utils/attachments.js'
import {
  logEvent,
  type AnalyticsMetadata_I_VERIFIED_THIS_IS_NOT_CODE_OR_FILEPATHS,
} from 'src/services/analytics/index.js'
import { generateToolUseSummary } from '../services/toolUseSummary/toolUseSummaryGenerator.js'
import {
  createAttachmentMessage,
  filterDuplicateMemoryAttachments,
  getAttachmentMessages,
} from '../utils/attachments.js'
/* eslint-disable @typescript-eslint/no-require-imports */
const skillPrefetch = feature('EXPERIMENTAL_SKILL_SEARCH')
  ? (require('../services/skillSearch/prefetch.js') as typeof import('../services/skillSearch/prefetch.js'))
  : null
const searchExtraToolsPrefetch = feature('EXPERIMENTAL_SEARCH_EXTRA_TOOLS')
  ? (require('../services/searchExtraTools/prefetch.js') as typeof import('../services/searchExtraTools/prefetch.js'))
  : null
/* eslint-enable @typescript-eslint/no-require-imports */
import { SLEEP_TOOL_NAME } from '@claude-code-best/builtin-tools/tools/SleepTool/prompt.js'
import { queryCheckpoint } from '../utils/queryProfiler.js'
import { runTools } from '../services/tools/toolOrchestration.js'
import { count } from '../utils/array.js'
const taskSummaryModule = feature('BG_SESSIONS')
  ? (require('../utils/taskSummary.js') as typeof import('../utils/taskSummary.js'))
  : null

export function prefetchTools({ messages, toolUseContext }: TurnState) {
  // Start discovery before model I/O. Consume after all tool results so
  // regular user messages cannot interleave with tool_result blocks.
  const pendingSkillPrefetch = skillPrefetch?.startSkillDiscoveryPrefetch(
    null,
    messages,
    toolUseContext,
  )
  const pendingToolPrefetch =
    searchExtraToolsPrefetch?.startSearchExtraToolsPrefetch(
      toolUseContext.options.tools ?? [],
      messages,
    )

  return { pendingSkillPrefetch, pendingToolPrefetch }
}

export async function* runToolTurn(
  { params, config }: QueryRuntime,
  request: PreparedRequest,
  response: ModelResponse,
  queue: TurnQueue,
  prefetch: ReturnType<typeof prefetchTools>,
  pendingMemoryPrefetch: MemoryPrefetch | undefined,
): QueryStep<TurnState | Terminal> {
  const {
    systemPrompt,
    userContext,
    systemContext,
    querySource,
    maxTurns,
    canUseTool,
  } = params
  const {
    messages: messagesForQuery,
    toolUseContext,
    queryTracking,
    progress,
    taskBudgetRemaining,
  } = request
  let { tracking } = request
  const { turnCount } = progress
  const { pendingSkillPrefetch, pendingToolPrefetch } = prefetch
  const {
    assistantMessages,
    toolUseBlocks,
    toolResults,
    streamingToolExecutor,
  } = response
  const queryChainIdForAnalytics =
    queryTracking.chainId as AnalyticsMetadata_I_VERIFIED_THIS_IS_NOT_CODE_OR_FILEPATHS
  let shouldPreventContinuation = false
  let updatedToolUseContext = toolUseContext

  queryCheckpoint('query_tool_execution_start')

  logEvent(
    streamingToolExecutor
      ? 'tengu_streaming_tool_execution_used'
      : 'tengu_streaming_tool_execution_not_used',
    {
      tool_count: toolUseBlocks.length,
      queryChainId: queryChainIdForAnalytics,
      queryDepth: queryTracking.depth,
    },
  )
  const toolUpdates = streamingToolExecutor
    ? streamingToolExecutor.getRemainingResults()
    : runTools(toolUseBlocks, assistantMessages, canUseTool, toolUseContext)

  for await (const update of toolUpdates) {
    if (update.message) {
      yield update.message

      if (
        update.message.type === 'attachment' &&
        update.message.attachment!.type === 'hook_stopped_continuation'
      ) {
        shouldPreventContinuation = true
      }

      toolResults.push(
        ...normalizeMessagesForAPI(
          [update.message],
          toolUseContext.options.tools,
        ).filter(_ => _.type === 'user'),
      )
    }
    if (update.newContext) {
      updatedToolUseContext = {
        ...update.newContext,
        queryTracking,
      }
    }
  }
  queryCheckpoint('query_tool_execution_end')

  // Generate tool use summary after tool batch completes — passed to next recursive call
  let nextPendingToolUseSummary:
    | Promise<ToolUseSummaryMessage | null>
    | undefined
  if (
    config.gates.emitToolUseSummaries &&
    toolUseBlocks.length > 0 &&
    !toolUseContext.abortController.signal.aborted &&
    !toolUseContext.agentId // subagents don't surface in mobile UI — skip the Haiku call
  ) {
    const toolUseIds = toolUseBlocks.map(block => block.id)
    nextPendingToolUseSummary = generateToolUseSummary({
      ...projectToolSummary(
        toolUseBlocks,
        toolResults,
        assistantMessages.at(-1),
      ),
      signal: toolUseContext.abortController.signal,
      isNonInteractiveSession: toolUseContext.options.isNonInteractiveSession,
    })
      .then(summary => {
        if (summary) {
          return createToolUseSummaryMessage(summary, toolUseIds)
        }
        return null
      })
      .catch(() => null)
  }

  const limit = exceededTurnLimit(turnCount, maxTurns)
  if (toolUseContext.abortController.signal.aborted) {
    yield* finishInterruption(toolUseContext, true)
    if (limit) yield createAttachmentMessage(limit)
    return { reason: 'aborted_tools' }
  }
  // If a hook indicated to prevent continuation, stop here
  if (shouldPreventContinuation) {
    return { reason: 'hook_stopped' }
  }

  if (tracking?.compacted) {
    tracking = { ...tracking, turnCounter: tracking.turnCounter + 1 }
    logEvent('tengu_post_autocompact_turn', {
      turnId:
        tracking.turnId as AnalyticsMetadata_I_VERIFIED_THIS_IS_NOT_CODE_OR_FILEPATHS,
      turnCounter: tracking.turnCounter,

      queryChainId: queryChainIdForAnalytics,
      queryDepth: queryTracking.depth,
    })
  }

  // Be careful to do this after tool calls are done, because the API
  // will error if we interleave tool_result messages with regular user messages.

  // Instrumentation: Track message count before attachments
  logEvent('tengu_query_before_attachments', {
    messagesForQueryCount: messagesForQuery.length,
    assistantMessagesCount: assistantMessages.length,
    toolResultsCount: toolResults.length,
    queryChainId: queryChainIdForAnalytics,
    queryDepth: queryTracking.depth,
  })

  const sleepRan = toolUseBlocks.some(block => block.name === SLEEP_TOOL_NAME)
  const claim = await queue.claim(querySource, toolUseContext.agentId, sleepRan)
  for await (const attachment of getAttachmentMessages(
    null,
    updatedToolUseContext,
    null,
    claim.commands,
    messagesForQuery.concat(assistantMessages, toolResults),
    querySource,
  )) {
    yield attachment
    toolResults.push(attachment)
  }

  // Memory prefetch consume: only if settled and not already consumed on
  // an earlier iteration. If not settled yet, skip (zero-wait) and retry
  // next iteration — the prefetch gets as many chances as there are loop
  // iterations before the turn ends. readFileState (cumulative across
  // iterations) filters out memories the model already Read/Wrote/Edited
  // — including in earlier iterations, which the per-iteration
  // toolUseBlocks array would miss.
  if (
    pendingMemoryPrefetch &&
    pendingMemoryPrefetch.settledAt !== null &&
    pendingMemoryPrefetch.consumedOnIteration === -1
  ) {
    const memoryAttachments = filterDuplicateMemoryAttachments(
      await pendingMemoryPrefetch.promise,
      toolUseContext.readFileState,
    )
    for (const memAttachment of memoryAttachments) {
      const msg = createAttachmentMessage(memAttachment)
      yield msg
      toolResults.push(msg)
    }
    pendingMemoryPrefetch.consumedOnIteration = turnCount - 1
  }

  // Inject prefetched skill discovery. collectSkillDiscoveryPrefetch emits
  // hidden_by_main_turn — true when the prefetch resolved before this point
  // (should be >98% at AKI@250ms / Haiku@573ms vs turn durations of 2-30s).
  if (skillPrefetch && pendingSkillPrefetch) {
    const skillAttachments =
      await skillPrefetch.collectSkillDiscoveryPrefetch(pendingSkillPrefetch)
    for (const att of skillAttachments) {
      const msg = createAttachmentMessage(att)
      yield msg
      toolResults.push(msg)
    }
  }

  // Inject prefetched tool discovery.
  if (searchExtraToolsPrefetch && pendingToolPrefetch) {
    const toolAttachments =
      await searchExtraToolsPrefetch.collectSearchExtraToolsPrefetch(
        pendingToolPrefetch,
      )
    for (const att of toolAttachments) {
      const msg = createAttachmentMessage(att)
      yield msg
      toolResults.push(msg)
    }
  }

  claim.acknowledge()
  // Instrumentation: Track file change attachments after they're added
  const fileChangeAttachmentCount = count(
    toolResults,
    tr => tr.type === 'attachment' && tr.attachment.type === 'edited_text_file',
  )

  logEvent('tengu_query_after_attachments', {
    totalToolResultsCount: toolResults.length,
    fileChangeAttachmentCount,
    queryChainId: queryChainIdForAnalytics,
    queryDepth: queryTracking.depth,
  })

  // Refresh tools between turns so newly-connected MCP servers become available
  if (updatedToolUseContext.options.refreshTools) {
    const refreshedTools = updatedToolUseContext.options.refreshTools()
    if (refreshedTools !== updatedToolUseContext.options.tools) {
      updatedToolUseContext = {
        ...updatedToolUseContext,
        options: {
          ...updatedToolUseContext.options,
          tools: refreshedTools,
        },
      }
    }
  }

  const toolUseContextWithQueryTracking = {
    ...updatedToolUseContext,
    queryTracking,
  }

  // Periodic task summary for `claude ps` — fires mid-turn so a
  // long-running agent still refreshes what it's working on. Gated
  // only on !agentId so every top-level conversation (REPL, SDK, HFI,
  // remote) generates summaries; subagents/forks don't.
  if (feature('BG_SESSIONS')) {
    if (
      !toolUseContext.agentId &&
      taskSummaryModule!.shouldGenerateTaskSummary()
    ) {
      taskSummaryModule!.maybeGenerateTaskSummary({
        systemPrompt,
        userContext,
        systemContext,
        toolUseContext,
        forkContextMessages: messagesForQuery.concat(
          assistantMessages,
          toolResults,
        ),
      })
    }
  }

  if (limit) {
    yield createAttachmentMessage(limit)
    return { reason: 'max_turns', turnCount: limit.turnCount }
  }

  queryCheckpoint('query_recursive_call')
  return {
    messages: messagesForQuery.concat(assistantMessages, toolResults),
    toolUseContext: toolUseContextWithQueryTracking,
    tracking,
    progress: advanceTurn(progress, { reason: 'next_turn' }),
    taskBudgetRemaining,
    pendingToolUseSummary: nextPendingToolUseSummary,
  }
}
