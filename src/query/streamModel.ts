import { feature } from 'bun:bundle'
import type { AssistantMessage } from '../types/message.js'
import {
  createSystemMessage,
  createAssistantAPIErrorMessage,
  createMicrocompactBoundaryMessage,
  stripSignatureBlocks,
  normalizeMessagesForAPI,
} from '../utils/messages.js'
import { doesMostRecentAssistantMessageExceed200k } from '../utils/tokens.js'
import { prependUserContext } from '../utils/api.js'
import { findToolByName } from '../Tool.js'
import {
  getToolBlocks,
  forObserver,
} from '../application/query/messageProjection.js'
import type { Terminal } from '../core/query/transitions.js'
import { isRecoverableError } from './recovery.js'
import {
  yieldMissingToolResultBlocks,
  finishInterruption,
} from './toolMessages.js'
import type {
  PreparedRequest,
  QueryRuntime,
  QueryStep,
  ModelResponse,
} from './types.js'
import { logAntError } from '../utils/debug.js'
import { FallbackTriggeredError } from '../services/api/withRetry.js'
import {
  logEvent,
  type AnalyticsMetadata_I_VERIFIED_THIS_IS_NOT_CODE_OR_FILEPATHS,
} from 'src/services/analytics/index.js'
import { ImageSizeError } from '../utils/imageValidation.js'
import { ImageResizeError } from '../utils/imageResizer.js'
import { logError } from '../utils/log.js'
import {
  getRuntimeMainLoopModel,
  renderModelName,
} from '../utils/model/model.js'
import { executePostSamplingHooks } from '../utils/hooks/postSamplingHooks.js'
import { createDumpPromptsFetch } from '../services/api/dumpPrompts.js'
import { StreamingToolExecutor } from '../services/tools/StreamingToolExecutor.js'
import { queryCheckpoint } from '../utils/queryProfiler.js'
import {
  createCacheWarningMessage,
  getCacheThreshold,
  isCacheWarningEnabled,
  shouldShowCacheWarning,
} from '../utils/cacheWarning.js'

/** Stream one request. The per-attempt buffers belong to the active model only. */
export async function* streamModel(
  { params, deps, config }: QueryRuntime,
  request: PreparedRequest,
): QueryStep<ModelResponse | Terminal> {
  const {
    systemPrompt,
    userContext,
    systemContext,
    canUseTool,
    fallbackModel,
    querySource,
    skipCacheWrite,
  } = params
  const {
    toolUseContext,
    queryTracking,
    fullSystemPrompt,
    pendingCacheEdits,
    mediaRecoveryEnabled,
    taskBudgetRemaining,
    pendingToolUseSummary,
  } = request
  const { maxOutputTokensOverride } = request.progress
  const queryChainIdForAnalytics =
    queryTracking.chainId as AnalyticsMetadata_I_VERIFIED_THIS_IS_NOT_CODE_OR_FILEPATHS
  const assistantMessages: ModelResponse['assistantMessages'] = []
  const toolResults: ModelResponse['toolResults'] = []
  const toolUseBlocks: ModelResponse['toolUseBlocks'] = []
  queryCheckpoint('query_setup_start')
  const newExecutor = () =>
    config.gates.streamingToolExecution
      ? new StreamingToolExecutor(
          toolUseContext.options.tools,
          canUseTool,
          toolUseContext,
        )
      : null
  let streamingToolExecutor = newExecutor()
  function resetAttempt() {
    assistantMessages.length = 0
    toolResults.length = 0
    toolUseBlocks.length = 0
    streamingToolExecutor?.discard()
    streamingToolExecutor = newExecutor()
  }

  let messagesForQuery = request.messages
  const appState = toolUseContext.getAppState()
  const permissionMode = appState.toolPermissionContext.mode
  let currentModel = getRuntimeMainLoopModel({
    permissionMode,
    mainLoopModel: toolUseContext.options.mainLoopModel,
    exceeds200kTokens:
      permissionMode === 'plan' &&
      doesMostRecentAssistantMessageExceed200k(messagesForQuery),
  })

  queryCheckpoint('query_setup_end')

  // Create fetch wrapper once per query session to avoid memory retention.
  // Each call to createDumpPromptsFetch creates a closure that captures the request body.
  // Creating it once means only the latest request body is retained (~700KB),
  // instead of all request bodies from the session (~500MB for long sessions).
  // Note: agentId is effectively constant during a query() call - it only changes
  // between queries (e.g., /clear command or session resume).
  const dumpPromptsFetch = config.gates.isAnt
    ? createDumpPromptsFetch(toolUseContext.agentId ?? config.sessionId)
    : undefined

  queryCheckpoint('query_api_loop_start')
  try {
    while (true) {
      try {
        let streamingFallbackOccurred = false
        queryCheckpoint('query_api_streaming_start')
        for await (const message of deps.callModel({
          messages: prependUserContext(messagesForQuery, userContext),
          systemPrompt: fullSystemPrompt,
          thinkingConfig: toolUseContext.options.thinkingConfig,
          tools: toolUseContext.options.tools,
          signal: toolUseContext.abortController.signal,
          options: {
            async getToolPermissionContext() {
              const appState = toolUseContext.getAppState()
              return appState.toolPermissionContext
            },
            model: currentModel,
            ...(config.gates.fastModeEnabled && {
              fastMode: appState.fastMode,
            }),
            toolChoice: undefined,
            isNonInteractiveSession:
              toolUseContext.options.isNonInteractiveSession,
            fallbackModel,
            onStreamingFallback: () => {
              streamingFallbackOccurred = true
            },
            querySource,
            agents: toolUseContext.options.agentDefinitions.activeAgents,
            allowedAgentTypes:
              toolUseContext.options.agentDefinitions.allowedAgentTypes,
            hasAppendSystemPrompt: !!toolUseContext.options.appendSystemPrompt,
            maxOutputTokensOverride,
            fetchOverride: dumpPromptsFetch,
            mcpTools: appState.mcp.tools,
            hasPendingMcpServers: appState.mcp.clients.some(
              c => c.type === 'pending',
            ),
            queryTracking,
            effortValue: appState.effortValue,
            advisorModel: appState.advisorModel,
            skipCacheWrite,
            agentId: toolUseContext.agentId,
            addNotification: toolUseContext.addNotification,
            ...(params.taskBudget && {
              taskBudget: {
                total: params.taskBudget.total,
                ...(taskBudgetRemaining !== undefined && {
                  remaining: taskBudgetRemaining,
                }),
              },
            }),
            langfuseTrace: toolUseContext.langfuseTrace,
          },
        })) {
          if (streamingFallbackOccurred) {
            // One callback marks one boundary, even when the new response has
            // multiple content blocks or a trailing message_delta.
            streamingFallbackOccurred = false
            // Yield tombstones for orphaned messages so they're removed from UI and transcript.
            // These partial messages (especially thinking blocks) have invalid signatures
            // that would cause "thinking blocks cannot be modified" API errors.
            for (const msg of assistantMessages) {
              yield { type: 'tombstone' as const, message: msg }
            }
            logEvent('tengu_orphaned_messages_tombstoned', {
              orphanedMessageCount: assistantMessages.length,
              queryChainId: queryChainIdForAnalytics,
              queryDepth: queryTracking.depth,
            })

            resetAttempt()
          }
          if (!isRecoverableError(message, querySource, mediaRecoveryEnabled)) {
            yield message.type === 'assistant'
              ? forObserver(message as AssistantMessage, name =>
                  findToolByName(toolUseContext.options.tools, name),
                )
              : message
          }
          if (message.type === 'assistant') {
            const assistantMessage = message as AssistantMessage
            assistantMessages.push(assistantMessage)
            const msgToolUseBlocks = getToolBlocks(assistantMessage)
            toolUseBlocks.push(...msgToolUseBlocks)
            if (
              streamingToolExecutor &&
              !toolUseContext.abortController.signal.aborted
            ) {
              for (const toolBlock of msgToolUseBlocks) {
                streamingToolExecutor.addTool(toolBlock, assistantMessage)
              }
            }
          }

          if (
            streamingToolExecutor &&
            !toolUseContext.abortController.signal.aborted
          ) {
            for (const result of streamingToolExecutor.getCompletedResults()) {
              if (result.message) {
                yield result.message
                toolResults.push(
                  ...normalizeMessagesForAPI(
                    [result.message],
                    toolUseContext.options.tools,
                  ).filter(_ => _.type === 'user'),
                )
              }
            }
          }
        }
        queryCheckpoint('query_api_streaming_end')

        // Yield deferred microcompact boundary message using actual API-reported
        // token deletion count instead of client-side estimates.
        // Entire block gated behind feature() so the excluded string
        // is eliminated from external builds.

        if (feature('CACHED_MICROCOMPACT')) {
          if (pendingCacheEdits) {
            const lastAssistant = assistantMessages.at(-1)
            // The API field is cumulative/sticky across requests, so we
            // subtract the baseline captured before this request to get the delta.
            const usage = lastAssistant?.message.usage
            const cumulativeDeleted = usage
              ? ((usage as unknown as Record<string, number>)
                  .cache_deleted_input_tokens ?? 0)
              : 0
            const deletedTokens = Math.max(
              0,
              cumulativeDeleted - pendingCacheEdits.baselineCacheDeletedTokens,
            )
            if (deletedTokens > 0) {
              yield createMicrocompactBoundaryMessage(
                pendingCacheEdits.trigger,
                0,
                deletedTokens,
                pendingCacheEdits.deletedToolIds,
                [],
              )
            }
          }
        }
        break
      } catch (innerError) {
        if (
          innerError instanceof FallbackTriggeredError &&
          fallbackModel &&
          fallbackModel !== currentModel
        ) {
          currentModel = fallbackModel
          // Clear assistant messages since we'll retry the entire request
          yield* yieldMissingToolResultBlocks(
            assistantMessages,
            'Model fallback triggered',
          )

          resetAttempt()
          // Update tool use context with new model
          toolUseContext.options.mainLoopModel = fallbackModel

          // Thinking signatures are model-bound: replaying a protected-thinking
          // block (e.g. capybara) to an unprotected fallback (e.g. opus) 400s.
          // Strip before retry so the fallback model gets clean history.
          if (process.env.USER_TYPE === 'ant') {
            messagesForQuery = stripSignatureBlocks(messagesForQuery)
          }

          request.messages = messagesForQuery
          // Log the fallback event
          logEvent('tengu_model_fallback_triggered', {
            original_model:
              innerError.originalModel as AnalyticsMetadata_I_VERIFIED_THIS_IS_NOT_CODE_OR_FILEPATHS,
            fallback_model:
              fallbackModel as AnalyticsMetadata_I_VERIFIED_THIS_IS_NOT_CODE_OR_FILEPATHS,
            entrypoint:
              'cli' as AnalyticsMetadata_I_VERIFIED_THIS_IS_NOT_CODE_OR_FILEPATHS,
            queryChainId: queryChainIdForAnalytics,
            queryDepth: queryTracking.depth,
          })

          // Yield system message about fallback — use 'warning' level so
          // users see the notification without needing verbose mode
          yield createSystemMessage(
            `Switched to ${renderModelName(innerError.fallbackModel)} due to high demand for ${renderModelName(innerError.originalModel)}`,
            'warning',
          )

          continue
        }
        throw innerError
      }
    }
  } catch (error) {
    logError(error)
    const errorMessage = error instanceof Error ? error.message : String(error)
    logEvent('tengu_query_error', {
      assistantMessages: assistantMessages.length,

      toolUses: toolUseBlocks.length,
      queryChainId: queryChainIdForAnalytics,
      queryDepth: queryTracking.depth,
    })

    // Handle image size/resize errors with user-friendly messages
    if (error instanceof ImageSizeError || error instanceof ImageResizeError) {
      yield createAssistantAPIErrorMessage({
        content: error.message,
      })
      return { reason: 'image_error' }
    }

    // Generally queryModelWithStreaming should not throw errors but instead
    // yield them as synthetic assistant messages. However if it does throw
    // due to a bug, we may end up in a state where we have already emitted
    // a tool_use block but will stop before emitting the tool_result.
    yield* yieldMissingToolResultBlocks(assistantMessages, errorMessage)

    // Surface the real error instead of a misleading "[Request interrupted
    // by user]" — this path is a model/runtime failure, not a user action.
    // SDK consumers were seeing phantom interrupts on e.g. Node 18's missing
    // Array.prototype.with(), masking the actual cause.
    yield createAssistantAPIErrorMessage({
      content: errorMessage,
    })

    // To help track down bugs, log loudly for ants
    logAntError('Query error', error)
    return { reason: 'model_error', error }
  }

  // 检测缓存命中率并在需要时 yield 警告消息
  // 必须在 executePostSamplingHooks 之前执行，确保警告消息在工具结果之前显示
  if (
    assistantMessages.length > 0 &&
    !toolUseContext.options.isNonInteractiveSession
  ) {
    const lastAssistant = assistantMessages.at(-1)
    const usage = lastAssistant?.message?.usage as
      | {
          input_tokens: number
          cache_creation_input_tokens: number
          cache_read_input_tokens: number
        }
      | undefined
    if (usage && isCacheWarningEnabled()) {
      const warningInfo = shouldShowCacheWarning(
        usage,
        querySource,
        getCacheThreshold(),
      )
      if (warningInfo) {
        yield createCacheWarningMessage(warningInfo)
      }
    }
  }

  // Execute post-sampling hooks after model response is complete
  if (assistantMessages.length > 0) {
    void executePostSamplingHooks(
      messagesForQuery.concat(assistantMessages),
      systemPrompt,
      userContext,
      systemContext,
      toolUseContext,
      querySource,
    )
  }

  // We need to handle a streaming abort before anything else.
  // When using streamingToolExecutor, we must consume getRemainingResults() so the
  // executor can generate synthetic tool_result blocks for queued/in-progress tools.
  // Without this, tool_use blocks would lack matching tool_result blocks.
  if (toolUseContext.abortController.signal.aborted) {
    if (streamingToolExecutor) {
      // Consume remaining results - executor generates synthetic tool_results for
      // aborted tools since it checks the abort signal in executeTool()
      for await (const update of streamingToolExecutor.getRemainingResults()) {
        if (update.message) {
          yield update.message
        }
      }
    } else {
      yield* yieldMissingToolResultBlocks(
        assistantMessages,
        'Interrupted by user',
      )
    }

    yield* finishInterruption(toolUseContext, false)
    return { reason: 'aborted_streaming' }
  }
  // Yield tool use summary from previous turn — haiku (~1s) resolved during model streaming (5-30s)
  if (pendingToolUseSummary) {
    const summary = await pendingToolUseSummary
    if (summary) {
      yield summary
    }
  }

  return {
    assistantMessages,
    toolResults,
    toolUseBlocks,
    streamingToolExecutor,
  }
}
