import type {
  BetaToolUnion,
  BetaMessage,
  BetaUsage,
} from '@anthropic-ai/sdk/resources/beta/messages/messages.mjs'
import type { BetaRawMessageStreamEvent } from '@anthropic-ai/sdk/resources/beta/messages/messages.mjs'
import type { SystemPrompt } from '../../../utils/systemPromptType.js'
import type {
  Message,
  StreamEvent,
  SystemAPIErrorMessage,
  AssistantMessage,
  UserMessage,
} from '../../../types/message.js'
import type { AgentId } from '../../../types/ids.js'
import type { Tools } from '../../../Tool.js'
import { getSessionId } from '../../../bootstrap/state.js'
import { getOpenAIClient } from './client.js'
import {
  formatOpenAIPromptCacheKey,
  getOfficialOpenAIPromptCacheKey,
  updateOpenAIUsage,
} from './openaiShared.js'
import {
  anthropicMessagesToOpenAI,
  resolveOpenAIModel,
  adaptOpenAIStreamToAnthropic,
  anthropicToolsToOpenAI,
  anthropicToolChoiceToOpenAI,
} from '@ant/model-provider'
import { isChatGPTAuthEnabled } from './chatgptAuth.js'
import {
  adaptResponsesStreamToAnthropic,
  buildResponsesRequest,
  createChatGPTResponsesStream,
  type ResponsesReasoningEffort,
} from './responsesAdapter.js'
import { normalizeMessagesForAPI } from '../../../utils/messages.js'
import { toolToAPISchema } from '../../../utils/api.js'
import {
  getEmptyToolPermissionContext,
  toolMatchesName,
} from '../../../Tool.js'
import { logForDebugging } from '../../../utils/debug.js'
import { addToTotalSessionCost } from '../../../cost-tracker.js'
import { calculateUSDCost } from '../../../utils/modelCost.js'
import {
  isOpenAIThinkingEnabled,
  resolveOpenAIMaxTokens,
  buildOpenAIRequestBody,
} from './requestBody.js'
import { recordLLMObservation } from '../../../services/langfuse/tracing.js'
import {
  convertMessagesToLangfuse,
  convertOutputToLangfuse,
  convertToolsToLangfuse,
} from '../../../services/langfuse/convert.js'
export {
  isOpenAIThinkingEnabled,
  resolveOpenAIMaxTokens,
  buildOpenAIRequestBody,
}
import { getModelMaxOutputTokens } from '../../../utils/context.js'
import type { Options } from '../claude.js'
import { randomUUID } from 'crypto'
import {
  createAssistantAPIErrorMessage,
  createSystemAPIErrorMessage,
  createUserMessage,
  normalizeContentFromAPI,
} from '../../../utils/messages.js'
import { sleep } from '../../../utils/sleep.js'
import { APIUserAbortError } from '@anthropic-ai/sdk'
import type { APIError } from '@anthropic-ai/sdk'
import { isEnvTruthy } from '../../../utils/envUtils.js'
import {
  describeRetryAfterTooLong,
  describeRetryExhaustion,
  getOpenAIRetryAfterMs,
  getOpenAIRetryBudget,
  getOpenAIRetryDelayMs,
  isRetryableOpenAIError,
  OPENAI_MAX_RETRY_AFTER_MS,
  OpenAIStreamTruncatedError,
} from './retry.js'
import type { SDKAssistantMessageError } from '../../../entrypoints/agentSdkTypes.js'
import {
  isSearchExtraToolsEnabled,
  isDeferredToolsDeltaEnabled,
} from '../../../utils/searchExtraTools.js'
import {
  formatDeferredToolLine,
  isDeferredTool,
  SEARCH_EXTRA_TOOLS_TOOL_NAME,
} from '@claude-code-best/builtin-tools/tools/SearchExtraToolsTool/prompt.js'

function convertToResponsesReasoningEffort(
  effortValue: unknown,
): ResponsesReasoningEffort | undefined {
  if (effortValue === 'low') return 'low'
  if (effortValue === 'medium') return 'medium'
  if (effortValue === 'high') return 'high'
  if (effortValue === 'xhigh') return 'xhigh'
  if (effortValue === 'max') return 'max'
  if (typeof effortValue === 'number') return 'high'
  return undefined
}

function getChatGPTResponsesReasoningEffort(
  effortValue: unknown,
): ResponsesReasoningEffort | undefined {
  const envOverride = process.env.CLAUDE_CODE_EFFORT_LEVEL?.toLowerCase()
  if (envOverride === 'auto' || envOverride === 'unset') return undefined
  return (
    convertToResponsesReasoningEffort(envOverride) ??
    convertToResponsesReasoningEffort(effortValue) ??
    'medium'
  )
}

/**
 * Mirrors the Anthropic request path's deferred-tool announcement for OpenAI.
 *
 * OpenAI-compatible endpoints cannot consume Anthropic's `defer_loading` or
 * `tool_reference` beta payloads directly, so the model needs the same textual
 * list of deferred MCP tool names that Anthropic receives before it can ask
 * SearchExtraToolsTool to load their full schemas.
 */
function prependDeferredToolListIfNeeded(
  messages: (AssistantMessage | UserMessage)[],
  tools: Tools,
  deferredToolNames: Set<string>,
  useSearchExtraTools: boolean,
): (AssistantMessage | UserMessage)[] {
  if (!useSearchExtraTools || isDeferredToolsDeltaEnabled()) return messages

  const deferredToolList = tools
    .filter(tool => deferredToolNames.has(tool.name))
    .map(formatDeferredToolLine)
    .sort()
    .join('\n')

  if (!deferredToolList) return messages

  return [
    createUserMessage({
      content: `<available-deferred-tools>\n${deferredToolList}\n</available-deferred-tools>`,
      isMeta: true,
    }),
    ...messages,
  ]
}

function isOpenAIConvertibleMessage(
  msg: Message,
): msg is AssistantMessage | UserMessage {
  return msg.type === 'assistant' || msg.type === 'user'
}

/**
 * Assemble the final AssistantMessage (and optional max_tokens error) from
 * accumulated stream state. Extracted to avoid duplication between the
 * `message_stop` handler and the post-loop safety fallback.
 */
function assembleFinalAssistantOutputs(params: {
  partialMessage: BetaMessage | null
  contentBlocks: Record<number, Record<string, unknown>>
  tools: Tools
  agentId: string | undefined
  usage: {
    input_tokens: number
    output_tokens: number
    cache_creation_input_tokens: number
    cache_read_input_tokens: number
  }
  stopReason: string | null
  maxTokens: number
}): (AssistantMessage | SystemAPIErrorMessage)[] {
  const {
    partialMessage,
    contentBlocks,
    tools,
    agentId,
    usage,
    stopReason,
    maxTokens,
  } = params
  const outputs: (AssistantMessage | SystemAPIErrorMessage)[] = []

  const allBlocks = Object.keys(contentBlocks)
    .sort((a, b) => Number(a) - Number(b))
    .map(k => contentBlocks[Number(k)])
    .filter(Boolean)

  if (allBlocks.length > 0 && partialMessage) {
    outputs.push({
      message: {
        ...partialMessage,
        content: normalizeContentFromAPI(
          allBlocks as unknown as BetaMessage['content'],
          tools,
          agentId as AgentId | undefined,
        ),
        usage,
        stop_reason: stopReason,
        stop_sequence: null,
      } as AssistantMessage['message'],
      requestId: undefined,
      type: 'assistant',
      uuid: randomUUID(),
      timestamp: new Date().toISOString(),
    } as AssistantMessage)
  }

  if (stopReason === 'max_tokens') {
    outputs.push(
      createAssistantAPIErrorMessage({
        content:
          `Output truncated: response exceeded the ${maxTokens} token limit. ` +
          `Set OPENAI_MAX_TOKENS or CLAUDE_CODE_MAX_OUTPUT_TOKENS to override.`,
        apiError: 'max_output_tokens',
        error: 'max_output_tokens',
      }),
    )
  }

  return outputs
}

/**
 * OpenAI-compatible query path. Converts Anthropic-format messages/tools to
 * OpenAI format, calls the OpenAI-compatible endpoint, and converts the
 * SSE stream back to Anthropic BetaRawMessageStreamEvent for consumption
 * by the existing query pipeline.
 */
export async function* queryModelOpenAI(
  messages: Message[],
  systemPrompt: SystemPrompt,
  tools: Tools,
  signal: AbortSignal,
  options: Options,
): AsyncGenerator<
  StreamEvent | AssistantMessage | SystemAPIErrorMessage,
  void
> {
  try {
    // 1. Resolve model name
    const openaiModel = resolveOpenAIModel(options.model)

    // 2. Normalize messages using shared preprocessing
    const messagesForAPI = normalizeMessagesForAPI(messages, tools)

    // 3. Check if tool search is enabled (similar to Anthropic path)
    const useSearchExtraTools = await isSearchExtraToolsEnabled(
      options.model,
      tools,
      options.getToolPermissionContext ||
        (async () => getEmptyToolPermissionContext()),
      options.agents || [],
      options.querySource,
    )

    // 4. Build deferred tools set (similar to Anthropic path)
    const deferredToolNames = new Set<string>()
    if (useSearchExtraTools) {
      for (const t of tools) {
        if (isDeferredTool(t)) deferredToolNames.add(t.name)
      }
    }

    // 5. Filter tools (similar to Anthropic path)
    // Never include deferred tools in the API tools array — they are invoked
    // via ExecuteExtraTool which looks them up from the global tool registry
    // at runtime. Keeping the tools array stable preserves the prompt cache.
    let filteredTools = tools
    if (useSearchExtraTools && deferredToolNames.size > 0) {
      filteredTools = tools.filter(tool => {
        // Always include non-deferred tools
        if (!deferredToolNames.has(tool.name)) return true
        // Always include SearchExtraToolsTool (so it can discover more tools)
        if (toolMatchesName(tool, SEARCH_EXTRA_TOOLS_TOOL_NAME)) return true
        // All other deferred tools are excluded — use ExecuteExtraTool instead
        return false
      })
    }

    // 6. Build tool schemas with deferLoading flag
    const toolSchemas = await Promise.all(
      filteredTools.map(tool =>
        toolToAPISchema(tool, {
          getToolPermissionContext: options.getToolPermissionContext,
          tools,
          agents: options.agents,
          allowedAgentTypes: options.allowedAgentTypes,
          model: options.model,
          deferLoading: useSearchExtraTools && deferredToolNames.has(tool.name),
        }),
      ),
    )

    // 7. Filter out non-standard tools (server tools like advisor)
    const standardTools = toolSchemas.filter(
      (t): t is BetaToolUnion & { type: string } => {
        const anyT = t as unknown as Record<string, unknown>
        return (
          anyT.type !== 'advisor_20260301' && anyT.type !== 'computer_20250124'
        )
      },
    )

    // 8. Convert messages and tools to OpenAI format
    const enableThinking = isOpenAIThinkingEnabled(openaiModel)
    const openAIConvertibleMessages = messagesForAPI.filter(
      isOpenAIConvertibleMessage,
    )
    const messagesWithDeferredToolList = prependDeferredToolListIfNeeded(
      openAIConvertibleMessages,
      tools,
      deferredToolNames,
      useSearchExtraTools,
    )
    const openaiMessages = anthropicMessagesToOpenAI(
      messagesWithDeferredToolList,
      systemPrompt,
      { enableThinking },
    )
    const openaiTools = anthropicToolsToOpenAI(standardTools)
    const openaiToolChoice = anthropicToolChoiceToOpenAI(options.toolChoice)
    const reasoningEffort = getChatGPTResponsesReasoningEffort(
      options.effortValue,
    )

    // 9. Log tool filtering details
    if (useSearchExtraTools) {
      const includedDeferredTools = filteredTools.filter(t =>
        deferredToolNames.has(t.name),
      ).length
      logForDebugging(
        `[OpenAI] Tool search enabled: ${includedDeferredTools}/${deferredToolNames.size} deferred tools included, total tools=${openaiTools.length}`,
      )
    } else {
      logForDebugging(
        `[OpenAI] Tool search disabled, total tools=${openaiTools.length}`,
      )
    }

    // 10. Compute max_tokens — required by most OpenAI-compatible endpoints.
    //     Without this the server uses a tiny default, and when
    //     thinking is enabled the thinking phase consumes the entire budget
    //     leaving no tokens for the final response.
    //
    //     Use upperLimit (not the slot-cap default) because the Anthropic path's
    //     slot-reservation cap (CAPPED_DEFAULT_MAX_TOKENS=8k) is paired with an
    //     auto-retry at 64k in query.ts. The OpenAI path has no such retry, so
    //     using the capped 8k default would silently truncate responses in
    //     multi-turn conversations where thinking consumes most of the budget.
    //
    //     Override priority:
    //     1. options.maxOutputTokensOverride (programmatic)
    //     2. OPENAI_MAX_TOKENS env var (OpenAI-specific, useful for local models
    //        with small context windows, e.g. RTX 3060 12GB running 65536-token models)
    //     3. CLAUDE_CODE_MAX_OUTPUT_TOKENS env var (generic override)
    //     4. upperLimit default (64000)
    const { upperLimit } = getModelMaxOutputTokens(openaiModel)
    const maxTokens = resolveOpenAIMaxTokens(
      upperLimit,
      options.maxOutputTokensOverride,
    )

    const useChatGPTResponses = isChatGPTAuthEnabled()
    // OpenAI's official OAuth and API-key routes share the same prompt-cache
    // contract. Scope the key to the real conversation so resumed turns stay
    // sticky while unrelated sessions do not share a routing bucket. Generic
    // compatible endpoints intentionally receive no OpenAI-specific fields.
    const sessionId = getSessionId()
    const sessionPromptCacheKey = formatOpenAIPromptCacheKey(sessionId)
    const promptCacheKey = useChatGPTResponses
      ? sessionPromptCacheKey
      : getOfficialOpenAIPromptCacheKey(process.env.OPENAI_BASE_URL, sessionId)
    const useOfficialOpenAICache = promptCacheKey !== undefined

    logForDebugging(
      `[OpenAI] Calling model=${openaiModel}, messages=${openaiMessages.length}, tools=${openaiTools.length}, thinking=${enableThinking}${promptCacheKey ? `, prompt_cache_key=${promptCacheKey}` : ''}`,
    )

    const allowPartialStream = isEnvTruthy(
      process.env.OPENAI_COMPAT_ALLOW_PARTIAL_STREAM,
    )
    let contentBlocks: Record<number, Record<string, unknown>> = {}
    let collectedMessages: AssistantMessage[] = []
    let partialMessage: BetaMessage | null = null
    let stopReason: string | null = null
    let usage = {
      input_tokens: 0,
      output_tokens: 0,
      cache_creation_input_tokens: 0,
      cache_read_input_tokens: 0,
    }
    let ttftMs = 0
    let start = Date.now()

    // 11. Call OpenAI API with streaming. ChatGPT subscription auth uses the
    // Codex Responses backend; API-key/OpenAI-compatible auth keeps the
    // existing Chat Completions adapter. Transient failures (429, 5xx,
    // connection drops, gateway outage messages, a stream that breaks off
    // mid-response) are retried here because this path returns before
    // withRetry and creates the SDK client with maxRetries: 0. Each attempt
    // starts from empty accumulators so a failed attempt's partial content is
    // never merged into the result.
    const retryStartedAt = Date.now()
    for (let attempt = 1; ; attempt++) {
      contentBlocks = {}
      collectedMessages = []
      partialMessage = null
      stopReason = null
      usage = {
        input_tokens: 0,
        output_tokens: 0,
        cache_creation_input_tokens: 0,
        cache_read_input_tokens: 0,
      }
      ttftMs = 0
      start = Date.now()
      let streamCompleted = false
      try {
        const adaptedStream = useChatGPTResponses
          ? adaptResponsesStreamToAnthropic(
              await createChatGPTResponsesStream({
                request: buildResponsesRequest({
                  model: openaiModel,
                  messages: openaiMessages,
                  tools: openaiTools,
                  toolChoice: openaiToolChoice,
                  reasoningEffort,
                  promptCacheKey: sessionPromptCacheKey,
                }),
                signal,
                fetchOverride: options.fetchOverride as unknown as typeof fetch,
              }),
              openaiModel,
            )
          : adaptOpenAIStreamToAnthropic(
              await getOpenAIClient({
                maxRetries: 0,
                fetchOverride: options.fetchOverride as unknown as typeof fetch,
                source: options.querySource,
              }).chat.completions.create(
                buildOpenAIRequestBody({
                  model: openaiModel,
                  messages: openaiMessages,
                  tools: openaiTools,
                  toolChoice: openaiToolChoice,
                  enableThinking,
                  maxTokens,
                  temperatureOverride: options.temperatureOverride,
                  promptCacheKey,
                }),
                { signal },
              ),
              openaiModel,
              { includeCacheWriteTokens: useOfficialOpenAICache },
            )

        // 12. Convert OpenAI stream to Anthropic events, then process into
        //     AssistantMessage + StreamEvent (matching the Anthropic path
        //     behavior). Consumption stays inside the retry boundary so a
        //     mid-stream connection drop is retried too.
        for await (const event of adaptedStream) {
          let eventRejected = false
          switch (event.type) {
            case 'message_start': {
              partialMessage = event.message
              ttftMs = Date.now() - start
              if (event.message.usage) {
                usage = {
                  ...usage,
                  ...(event.message.usage as unknown as typeof usage),
                }
              }
              break
            }
            case 'content_block_start': {
              const idx = event.index
              const cb = event.content_block
              if (cb.type === 'tool_use') {
                contentBlocks[idx] = { ...cb, input: '' }
              } else if (cb.type === 'text') {
                contentBlocks[idx] = { ...cb, text: '' }
              } else if (cb.type === 'thinking') {
                contentBlocks[idx] = { ...cb, thinking: '', signature: '' }
              } else {
                contentBlocks[idx] = { ...cb }
              }
              break
            }
            case 'content_block_delta': {
              const idx = event.index
              const delta = event.delta
              const block = contentBlocks[idx]
              if (!block) {
                eventRejected = true
                break
              }
              if (delta.type === 'text_delta') {
                if (block.type !== 'text') {
                  logForDebugging(
                    `[OpenAI] Dropping text_delta for ${String(block.type)} block at index ${idx}`,
                  )
                  eventRejected = true
                  break
                }
                block.text =
                  ((block.text as string | undefined) || '') + delta.text
              } else if (delta.type === 'input_json_delta') {
                if (block.type !== 'tool_use') {
                  logForDebugging(
                    `[OpenAI] Dropping input_json_delta for ${String(block.type)} block at index ${idx}`,
                  )
                  eventRejected = true
                  break
                }
                block.input =
                  ((block.input as string | undefined) || '') +
                  delta.partial_json
              } else if (delta.type === 'thinking_delta') {
                if (block.type !== 'thinking') {
                  logForDebugging(
                    `[OpenAI] Dropping thinking_delta for ${String(block.type)} block at index ${idx}`,
                  )
                  eventRejected = true
                  break
                }
                block.thinking =
                  ((block.thinking as string | undefined) || '') +
                  delta.thinking
              } else if (delta.type === 'signature_delta') {
                if (block.type !== 'thinking') {
                  logForDebugging(
                    `[OpenAI] Dropping signature_delta for ${String(block.type)} block at index ${idx}`,
                  )
                  eventRejected = true
                  break
                }
                block.signature = delta.signature
              }
              break
            }
            case 'content_block_stop': {
              // Block accumulation is complete; assembly happens at message_stop.
              break
            }
            case 'message_delta': {
              const deltaUsage = event.usage
              if (deltaUsage) {
                usage = updateOpenAIUsage(
                  usage,
                  deltaUsage as unknown as Parameters<
                    typeof updateOpenAIUsage
                  >[1],
                )
              }
              if (event.delta.stop_reason != null) {
                stopReason = event.delta.stop_reason
              }
              break
            }
            case 'message_stop': {
              // Assemble ONE AssistantMessage with ALL content blocks, matching the
              // Anthropic SDK path. Real usage (input + output tokens) is available
              // here and injected so tokenCountWithEstimation() can read it.
              if (partialMessage) {
                for (const output of assembleFinalAssistantOutputs({
                  partialMessage,
                  contentBlocks,
                  tools,
                  agentId: options.agentId,
                  usage,
                  stopReason,
                  maxTokens,
                })) {
                  if (output.type === 'assistant') {
                    collectedMessages.push(output)
                  }
                  yield output
                }
                // Reset partialMessage so the post-loop safety fallback does not
                // yield a second identical AssistantMessage.
                partialMessage = null
              }
              // Track cost and token usage
              if (usage.input_tokens + usage.output_tokens > 0) {
                const costUSD = calculateUSDCost(
                  openaiModel,
                  usage as unknown as BetaUsage,
                )
                addToTotalSessionCost(
                  costUSD,
                  usage as unknown as BetaUsage,
                  options.model,
                )
              }
              streamCompleted = true
              break
            }
          }

          // A delta rejected above must not reach display consumers either.
          if (eventRejected) continue

          // Also yield as StreamEvent for real-time display (matching Anthropic path)
          yield {
            type: 'stream_event',
            event,
            ...(event.type === 'message_start' ? { ttftMs } : undefined),
          } as StreamEvent

          // message_stop is terminal: stop reading so a connection reset after
          // it cannot trigger a retry that would publish a second answer.
          if (streamCompleted) break
        }

        // A stream that ends without message_stop never finished; retry it as
        // a cut-off response instead of storing the partial text as complete.
        // OPENAI_COMPAT_ALLOW_PARTIAL_STREAM=1 keeps the old behavior.
        if (!streamCompleted) {
          if (!allowPartialStream) {
            throw new OpenAIStreamTruncatedError(
              'OpenAI stream ended before completion (no finish_reason)',
            )
          }
          if (partialMessage) {
            for (const output of assembleFinalAssistantOutputs({
              partialMessage,
              contentBlocks,
              tools,
              agentId: options.agentId,
              usage,
              stopReason,
              maxTokens,
            })) {
              yield output
            }
          }
        }
        break
      } catch (error) {
        if (signal.aborted || !isRetryableOpenAIError(error)) {
          throw error
        }

        const budget = getOpenAIRetryBudget(error)
        if (attempt > budget.maxRetries) {
          throw describeRetryExhaustion(
            error,
            attempt,
            Date.now() - retryStartedAt,
          )
        }
        const retryAfterMs = getOpenAIRetryAfterMs(error)
        if (retryAfterMs !== null && retryAfterMs > OPENAI_MAX_RETRY_AFTER_MS) {
          throw describeRetryAfterTooLong(error, retryAfterMs)
        }
        const delayMs = getOpenAIRetryDelayMs(attempt, error, budget.maxDelayMs)
        yield createSystemAPIErrorMessage(
          error as unknown as APIError,
          delayMs,
          attempt,
          budget.maxRetries,
        )
        await sleep(delayMs, signal, {
          abortError: () => new APIUserAbortError(),
        })
      }
    }

    // Record LLM observation in Langfuse (no-op if not configured)
    recordLLMObservation(options.langfuseTrace ?? null, {
      model: openaiModel,
      provider: 'openai',
      input: convertMessagesToLangfuse(openaiMessages),
      output: convertOutputToLangfuse(collectedMessages),
      usage: {
        input_tokens: usage.input_tokens,
        output_tokens: usage.output_tokens,
        cache_creation_input_tokens: usage.cache_creation_input_tokens,
        cache_read_input_tokens: usage.cache_read_input_tokens,
      },
      startTime: new Date(start),
      endTime: new Date(),
      completionStartTime: ttftMs > 0 ? new Date(start + ttftMs) : undefined,
      tools: convertToolsToLangfuse(toolSchemas as unknown[]),
      ...(enableThinking && { thinking: { type: 'enabled' } }),
    })
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error)
    logForDebugging(`[OpenAI] Error: ${errorMessage}`, { level: 'error' })
    yield createAssistantAPIErrorMessage({
      content: `API Error: ${errorMessage}`,
      apiError: 'api_error',
      error: (error instanceof Error
        ? error
        : new Error(String(error))) as unknown as SDKAssistantMessageError,
    })
  }
}
