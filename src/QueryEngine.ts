import { feature } from 'bun:bundle'
import { randomUUID } from 'node:crypto'
import type { BetaRawMessageStreamEvent } from '@anthropic-ai/sdk/resources/beta/messages/messages.mjs'
import type { ContentBlockParam } from '@anthropic-ai/sdk/resources/messages.mjs'
import { EMPTY_USAGE, type NonNullableUsage } from '@ant/model-provider'
import type {
  SDKMessage,
  SDKPermissionDenial,
} from './entrypoints/agentSdkTypes.js'
import type { Message } from './types/message.js'
import type { AskOptions, QueryEngineConfig } from './query/engineConfig.js'
import {
  createEngineContext,
  resolveEnginePrompt,
} from './query/engineContext.js'
import {
  apiRetry,
  compactBoundary,
  localCommandMessages,
  replayUserMessage,
} from './query/sdkMessages.js'
import {
  buildSdkResult,
  finalResult,
  limitResult,
  type QueryResult,
} from './query/sdkResult.js'
import { selectableUserMessagesFilter } from './query/userMessageSelection.js'
import { StreamUsage } from './query/streamUsage.js'
import { TurnTranscript } from './application/query/transcript.js'
import { queryLimit } from './core/query/limits.js'
import { getTotalCost } from './cost-tracker.js'
import { toolMatchesName } from './Tool.js'
import { countToolCalls, isCompactBoundaryMessage } from './utils/messages.js'
import { processUserInput } from './utils/processUserInput/processUserInput.js'
import {
  handleOrphanedPermission,
  normalizeMessage,
} from './utils/queryHelpers.js'
import {
  getSessionId,
  isSessionPersistenceDisabled,
} from 'src/bootstrap/state.js'
import { getSlashCommandToolSkills } from './commands.js'
import type { CanUseToolFn } from './hooks/useCanUseTool.js'
import { query } from './query.js'
import { SYNTHETIC_OUTPUT_TOOL_NAME } from '@claude-code-best/builtin-tools/tools/SyntheticOutputTool/SyntheticOutputTool.js'
import { createAbortController } from './utils/abortController.js'
import { getCwd } from './utils/cwd.js'
import { isBareMode, isEnvTruthy } from './utils/envUtils.js'
import {
  type FileHistoryState,
  fileHistoryEnabled,
  fileHistoryMakeSnapshot,
} from './utils/fileHistory.js'
import {
  cloneFileStateCache,
  type FileStateCache,
} from './utils/fileStateCache.js'
import { headlessProfilerCheckpoint } from './utils/headlessProfiler.js'
import { registerStructuredOutputEnforcement } from './utils/hooks/hookHelpers.js'
import { getInMemoryErrors, logError } from './utils/log.js'
import { loadAllPluginsCacheOnly } from './utils/plugins/pluginLoader.js'
import { setCwd } from './utils/Shell.js'
import {
  flushSessionStorage,
  removeTranscriptMessage,
  recordTranscript,
} from './utils/sessionStorage.js'
import {
  buildSystemInitMessage,
  sdkCompatToolName,
} from './utils/messages/systemInit.js'
// Dead code elimination: conditional import for snip compaction
/* eslint-disable @typescript-eslint/no-require-imports */
const snipModule = feature('HISTORY_SNIP')
  ? (require('./services/compact/snipCompact.js') as typeof import('./services/compact/snipCompact.js'))
  : null
const snipProjection = feature('HISTORY_SNIP')
  ? (require('./services/compact/snipProjection.js') as typeof import('./services/compact/snipProjection.js'))
  : null
/* eslint-enable @typescript-eslint/no-require-imports */

export type { QueryEngineConfig } from './query/engineConfig.js'

/**
 * QueryEngine owns the query lifecycle and session state for a conversation.
 * It extracts the core logic from ask() into a standalone class that can be
 * used by both the headless/SDK path and (in a future phase) the REPL.
 *
 * One QueryEngine per conversation. Each submitMessage() call starts a new
 * turn within the same conversation. State (messages, file cache, usage, etc.)
 * persists across turns.
 */
export class QueryEngine {
  private readonly config: QueryEngineConfig
  private mutableMessages: Message[]
  private abortController: AbortController
  private totalUsage: NonNullableUsage
  private hasHandledOrphanedPermission = false
  private readonly readFileState: FileStateCache
  // Turn-scoped skill discovery tracking (feeds was_discovered on
  // tengu_skill_tool_invocation). Must persist across the two
  // processUserInputContext rebuilds inside submitMessage, but is cleared
  // at the start of each submitMessage to avoid unbounded growth across
  // many turns in SDK mode.
  private readonly discoveredSkillNames = new Set<string>()
  private readonly loadedNestedMemoryPaths = new Set<string>()

  constructor(config: QueryEngineConfig) {
    this.config = config
    this.mutableMessages = config.initialMessages ?? []
    this.abortController = config.abortController ?? createAbortController()
    this.readFileState = config.readFileCache
    this.totalUsage = EMPTY_USAGE
  }

  async *submitMessage(
    prompt: string | ContentBlockParam[],
    options?: { uuid?: string; isMeta?: boolean },
  ): AsyncGenerator<SDKMessage, void, unknown> {
    const {
      cwd,
      commands,
      tools,
      mcpClients,
      maxTurns,
      maxBudgetUsd,
      taskBudget,
      canUseTool,
      fallbackModel,
      jsonSchema,
      getAppState,
      setAppState,
      replayUserMessages = false,
      includePartialMessages = false,
      agents = [],
      orphanedPermission,
    } = this.config
    this.discoveredSkillNames.clear()
    const permissionDenials: SDKPermissionDenial[] = []
    setCwd(cwd)
    const persistSession = !isSessionPersistenceDisabled()
    const startTime = Date.now()

    const wrappedCanUseTool: CanUseToolFn = async (...args) => {
      const result = await canUseTool(...args)
      if (result.behavior !== 'allow') {
        const [tool, input, , , toolUseID] = args
        permissionDenials.push({
          type: 'permission_denial',
          tool_name: sdkCompatToolName(tool.name),
          tool_use_id: toolUseID,
          tool_input: input,
        })
      }
      return result
    }

    const initialAppState = getAppState()
    const {
      initialMainLoopModel,
      initialThinkingConfig,
      userContext,
      systemContext,
      systemPrompt,
    } = await resolveEnginePrompt(this.config, initialAppState)
    // Register function hook for structured output enforcement
    const hasStructuredOutputTool = tools.some(t =>
      toolMatchesName(t, SYNTHETIC_OUTPUT_TOOL_NAME),
    )
    if (jsonSchema && hasStructuredOutputTool) {
      registerStructuredOutputEnforcement(setAppState, getSessionId())
    }

    const session = {
      runQuery: query,
      abortController: this.abortController,
      readFileState: this.readFileState,
      loadedNestedMemoryPaths: this.loadedNestedMemoryPaths,
      discoveredSkillNames: this.discoveredSkillNames,
    }
    const inputContext = createEngineContext(
      this.config,
      session,
      this.mutableMessages,
      initialMainLoopModel,
      initialThinkingConfig,
      update => {
        this.mutableMessages = update(this.mutableMessages)
      },
    )
    // Handle orphaned permission (only once per engine lifetime)
    if (orphanedPermission && !this.hasHandledOrphanedPermission) {
      this.hasHandledOrphanedPermission = true
      for await (const message of handleOrphanedPermission(
        orphanedPermission,
        tools,
        this.mutableMessages,
        inputContext,
      )) {
        yield message
      }
    }

    const {
      messages: messagesFromUserInput,
      shouldQuery,
      allowedTools,
      model: modelFromUserInput,
      resultText,
    } = await processUserInput({
      input: prompt,
      mode: 'prompt',
      setToolJSX: () => {},
      context: {
        ...inputContext,
        messages: this.mutableMessages,
      },
      messages: this.mutableMessages,
      uuid: options?.uuid,
      isMeta: options?.isMeta,
      querySource: 'sdk',
    })

    // Push new messages, including user input and any attachments
    this.mutableMessages.push(...messagesFromUserInput)

    const transcript = new TurnTranscript(
      this.mutableMessages,
      persistSession
        ? {
            record: recordTranscript,
            flush: flushSessionStorage,
            remove: removeTranscriptMessage,
            reportError: logError,
            eager: () =>
              isEnvTruthy(process.env.CLAUDE_CODE_EAGER_FLUSH) ||
              isEnvTruthy(process.env.CLAUDE_CODE_IS_COWORK),
            bare: isBareMode,
          }
        : undefined,
    )
    const { messages } = transcript
    if (messagesFromUserInput.length > 0) await transcript.persistInput()

    const messagesToAck = replayUserMessages
      ? messagesFromUserInput.filter(
          msg => !msg.toolUseResult && selectableUserMessagesFilter(msg),
        )
      : []
    // Update the ToolPermissionContext based on user input processing (as necessary)
    setAppState(prev => ({
      ...prev,
      toolPermissionContext: {
        ...prev.toolPermissionContext,
        alwaysAllowRules: {
          ...prev.toolPermissionContext.alwaysAllowRules,
          command: allowedTools,
        },
      },
    }))

    const mainLoopModel = modelFromUserInput ?? initialMainLoopModel

    const processUserInputContext = createEngineContext(
      this.config,
      session,
      messages,
      mainLoopModel,
      initialThinkingConfig,
    )
    headlessProfilerCheckpoint('before_skills_plugins')
    // Cache-only: headless/SDK/CCR startup must not block on network for
    // ref-tracked plugins. CCR populates the cache via CLAUDE_CODE_SYNC_PLUGIN_INSTALL
    // (headlessPluginInstall) or CLAUDE_CODE_PLUGIN_SEED_DIR before this runs;
    // SDK callers that need fresh source can call /reload-plugins.
    const [skills, { enabled: enabledPlugins }] = await Promise.all([
      getSlashCommandToolSkills(getCwd()),
      loadAllPluginsCacheOnly(),
    ])
    headlessProfilerCheckpoint('after_skills_plugins')

    yield buildSystemInitMessage({
      tools,
      mcpClients,
      model: mainLoopModel,
      permissionMode: initialAppState.toolPermissionContext.mode,
      commands,
      agents,
      skills,
      plugins: enabledPlugins,
      fastMode: initialAppState.fastMode,
    })

    // Record when system message is yielded for headless latency tracking
    headlessProfilerCheckpoint('system_message_yielded')

    const usage = new StreamUsage(this.totalUsage)
    let turnCount = 1
    const result = (outcome: QueryResult, count = turnCount) =>
      buildSdkResult(
        {
          startTime,
          model: mainLoopModel,
          fastMode: initialAppState.fastMode,
          usage: this.totalUsage,
          permissionDenials,
          turnCount: count,
          stopReason: usage.stopReason,
        },
        outcome,
      )

    if (!shouldQuery) {
      yield* localCommandMessages(messagesFromUserInput)
      await transcript.persistLocalCommand()
      yield result(
        { subtype: 'success', is_error: false, result: resultText ?? '' },
        messages.length - 1,
      )
      return
    }

    if (fileHistoryEnabled() && persistSession) {
      messagesFromUserInput
        .filter(selectableUserMessagesFilter)
        .forEach(message => {
          void fileHistoryMakeSnapshot(
            (updater: (prev: FileHistoryState) => FileHistoryState) => {
              setAppState(prev => ({
                ...prev,
                fileHistory: updater(prev.fileHistory),
              }))
            },
            message.uuid,
          )
        })
    }

    let hasAcknowledgedInitialMessages = false
    // Track structured output from StructuredOutput tool calls
    let structuredOutputFromTool: unknown
    // Reference-based watermark so error_during_execution's errors[] is
    // turn-scoped. A length-based index breaks when the 100-entry ring buffer
    // shift()s during the turn — the index slides. If this entry is rotated
    // out, lastIndexOf returns -1 and we include everything (safe fallback).
    const errorLogWatermark = getInMemoryErrors().at(-1)
    // Snapshot count before this query for delta-based retry limiting
    const initialStructuredOutputCalls = jsonSchema
      ? countToolCalls(this.mutableMessages, SYNTHETIC_OUTPUT_TOOL_NAME)
      : 0

    for await (const message of query({
      messages,
      systemPrompt,
      userContext,
      systemContext,
      canUseTool: wrappedCanUseTool,
      toolUseContext: processUserInputContext,
      fallbackModel,
      querySource: 'sdk',
      deps: this.config.deps,
      maxTurns,
      taskBudget,
    })) {
      const msg = message as Message
      if (
        message.type === 'assistant' ||
        message.type === 'user' ||
        isCompactBoundaryMessage(msg)
      ) {
        const tail = isCompactBoundaryMessage(msg)
          ? msg.compactMetadata?.preservedSegment?.tailUuid
          : undefined
        await transcript.recordMessage(msg, this.mutableMessages, tail)
        if (!hasAcknowledgedInitialMessages) {
          hasAcknowledgedInitialMessages = true
          for (const initial of messagesToAck) yield replayUserMessage(initial)
        }
      }

      switch (message.type) {
        case 'assistant':
        case 'user':
        case 'progress': {
          if (message.type === 'user') turnCount++
          if (
            message.type === 'assistant' &&
            typeof msg.message?.stop_reason === 'string'
          ) {
            usage.stopReason = msg.message.stop_reason
          }
          this.mutableMessages.push(msg)
          if (message.type === 'progress') transcript.recordAuxiliary(msg)
          yield* normalizeMessage(msg)
          break
        }
        case 'stream_event': {
          const event = message.event as BetaRawMessageStreamEvent
          usage.record(event)
          this.totalUsage = usage.total
          if (includePartialMessages) {
            yield {
              type: 'stream_event' as const,
              event,
              session_id: getSessionId(),
              parent_tool_use_id: null,
              uuid: randomUUID(),
            }
          }

          break
        }

        case 'attachment': {
          this.mutableMessages.push(msg)
          transcript.recordAuxiliary(msg)
          const attachment = msg.attachment
          if (attachment?.type === 'structured_output') {
            structuredOutputFromTool = attachment.data
          } else if (attachment?.type === 'max_turns_reached') {
            await transcript.flush()
            yield result(
              {
                subtype: 'error_max_turns',
                is_error: true,
                errors: [
                  `Reached maximum number of turns (${attachment.maxTurns})`,
                ],
              },
              typeof attachment.turnCount === 'number'
                ? attachment.turnCount
                : turnCount,
            )
            return
          } else if (
            replayUserMessages &&
            attachment?.type === 'queued_command'
          ) {
            yield replayUserMessage(msg)
          }
          break
        }
        case 'system': {
          // Snip boundary: replay on our store to remove zombie messages and
          // stale markers. The yielded boundary is a signal, not data to push —
          // the replay produces its own equivalent boundary. Without this,
          // markers persist and re-trigger on every turn, and mutableMessages
          // never shrinks (memory leak in long SDK sessions). The subtype
          // check lives inside the injected callback so feature-gated strings
          // stay out of this file (excluded-strings check).
          const snipResult = this.config.snipReplay?.(msg, this.mutableMessages)
          if (snipResult !== undefined) {
            if (snipResult.executed) {
              this.mutableMessages.length = 0
              this.mutableMessages.push(...snipResult.messages)
            }
            break
          }
          this.mutableMessages.push(msg)

          if (isCompactBoundaryMessage(msg) && msg.compactMetadata) {
            transcript.compact(this.mutableMessages)
            yield compactBoundary(msg)
          }
          if (msg.subtype === 'api_error') yield apiRetry(msg)
          break
        }
        case 'tool_use_summary':
          yield {
            type: 'tool_use_summary' as const,
            summary: msg.summary,
            preceding_tool_use_ids: msg.precedingToolUseIds,
            session_id: getSessionId(),
            uuid: msg.uuid,
          }
          break

        case 'tombstone':
          await transcript.discardAssistant(
            this.mutableMessages,
            message.message,
          )
          break
      }

      const limit = queryLimit({
        budget: maxBudgetUsd,
        totalCost: maxBudgetUsd === undefined ? undefined : getTotalCost(),
        structuredOutput:
          message.type === 'user' && jsonSchema
            ? {
                calls:
                  countToolCalls(
                    this.mutableMessages,
                    SYNTHETIC_OUTPUT_TOOL_NAME,
                  ) - initialStructuredOutputCalls,
                maxRetries: Number.parseInt(
                  process.env.MAX_STRUCTURED_OUTPUT_RETRIES || '5',
                  10,
                ),
              }
            : undefined,
      })
      if (limit) {
        await transcript.flush()
        yield result(limitResult(limit))
        return
      }
    }
    // Desktop can terminate the process immediately after receiving the result.
    await transcript.flush()
    yield result(
      finalResult(
        messages,
        usage.stopReason,
        structuredOutputFromTool,
        errorLogWatermark,
      ),
    )
  }

  interrupt(): void {
    this.abortController.abort()
  }

  /** Reset the abort controller so the next submitMessage() call can start
   *  with a fresh, non-aborted signal. Must be called after interrupt(). */
  resetAbortController(): void {
    this.abortController = createAbortController()
  }

  /** Expose the current abort signal for external consumers (e.g. ACP bridge). */
  getAbortSignal(): AbortSignal {
    return this.abortController.signal
  }

  getMessages(): readonly Message[] {
    return this.mutableMessages
  }

  getReadFileState(): FileStateCache {
    return this.readFileState
  }

  getSessionId(): string {
    return getSessionId()
  }

  setModel(model: string): void {
    this.config.userSpecifiedModel = model
  }
}

/**
 * Sends a single prompt to the Claude API and returns the response.
 * Assumes that claude is being used non-interactively -- will not
 * ask the user for permissions or further input.
 *
 * Convenience wrapper around QueryEngine for one-shot usage.
 */

export async function* ask({
  prompt,
  promptUuid,
  isMeta,
  mutableMessages = [],
  getReadFileCache,
  setReadFileCache,
  agents = [],
  ...options
}: AskOptions): AsyncGenerator<SDKMessage, void, unknown> {
  const engine = new QueryEngine({
    ...options,
    agents: agents ?? [],
    initialMessages: mutableMessages,
    readFileCache: cloneFileStateCache(getReadFileCache()),
    ...(feature('HISTORY_SNIP')
      ? {
          snipReplay: (yielded: Message, store: Message[]) => {
            if (!snipProjection!.isSnipBoundaryMessage(yielded))
              return undefined
            return snipModule!.snipCompactIfNeeded(store, { force: true })
          },
        }
      : {}),
  })

  try {
    yield* engine.submitMessage(prompt, {
      uuid: promptUuid,
      isMeta,
    })
  } finally {
    setReadFileCache(engine.getReadFileState())
  }
}
