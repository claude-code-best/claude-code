import { feature } from 'bun:bundle'
import type { TurnQueue } from './application/query/turnQueue.js'
import type { Terminal } from './core/query/transitions.js'
import { startTurn } from './core/query/turnPolicy.js'
import { getSessionId } from './bootstrap/state.js'
import { buildQueryConfig } from './query/config.js'
import { productionDeps } from './query/deps.js'
import { finishTurn } from './query/finishTurn.js'
import { prepareRequest } from './query/prepareRequest.js'
import { createTurnQueue } from './query/queue.js'
import { streamModel } from './query/streamModel.js'
import { createBudgetTracker } from './query/tokenBudget.js'
import { prefetchTools, runToolTurn } from './query/toolTurn.js'
import type {
  QueryParams,
  QueryRuntime,
  QueryStep,
  TurnState,
} from './query/types.js'
import { startRelevantMemoryPrefetch } from './utils/attachments.js'
import { logForDebugging } from './utils/debug.js'
import { logError } from './utils/log.js'
import {
  createTrace,
  endTrace,
  flushLangfuse,
  isLangfuseEnabled,
} from './services/langfuse/index.js'
import { getAPIProvider } from './utils/model/providers.js'

export type { QueryParams } from './query/types.js'

export async function* query(params: QueryParams): QueryStep<Terminal> {
  const queue = createTurnQueue()
  // Create Langfuse trace for this query turn (no-op if not configured).
  // When called as a sub-agent, langfuseTrace is already set by runAgent()
  // — reuse it instead of creating an independent trace.
  const ownsTrace = !params.toolUseContext.langfuseTrace
  logForDebugging(
    `[query] ownsTrace=${ownsTrace} incoming langfuseTrace=${params.toolUseContext.langfuseTrace ? 'present' : 'null/undefined'} isLangfuseEnabled=${isLangfuseEnabled()}`,
  )
  const langfuseTrace =
    params.toolUseContext.langfuseTrace ??
    (isLangfuseEnabled()
      ? createTrace({
          sessionId: getSessionId(),
          model: params.toolUseContext.options.mainLoopModel,
          provider: getAPIProvider(),
          input: params.messages,
          querySource: params.querySource,
        })
      : null)

  // Attach trace to toolUseContext so tool execution can record observations
  const paramsWithTrace: QueryParams = langfuseTrace
    ? {
        ...params,
        toolUseContext: { ...params.toolUseContext, langfuseTrace },
      }
    : params

  let terminal: Terminal | undefined

  let failure: { error: unknown } | undefined
  try {
    terminal = yield* queryLoop(paramsWithTrace, queue)
  } catch (error) {
    failure = { error }
    throw error
  } finally {
    await queue.finalize(terminal, failure).catch(logError)
    // Only end the trace if we created it — sub-agents own their traces
    if (ownsTrace) {
      const isAborted =
        terminal?.reason === 'aborted_streaming' ||
        terminal?.reason === 'aborted_tools'
      endTrace(langfuseTrace, undefined, isAborted ? 'interrupted' : undefined)
      // Flush the processor to release span data (including serialized
      // conversation history stored as langfuse.observation.input). Without
      // this, SpanImpl objects retain hundreds of KB of JSON until the
      // processor's batch timer fires (default 10s).
      await flushLangfuse()
    }

    // Break the closure chain: toolUseContext captures langfuseTrace which
    // holds SpanImpl → otperformance (the 571MB Performance object). Nulling
    // these after endTrace allows GC to reclaim the span tree.
    if (paramsWithTrace !== params) {
      paramsWithTrace.toolUseContext.langfuseTrace = null
      paramsWithTrace.toolUseContext.langfuseRootTrace = null
      paramsWithTrace.toolUseContext.langfuseBatchSpan = null
    }

    // Clear JSC's native Performance buffers. OTel (otperformance) references
    // globalThis.performance which stores marks/measures/resource timings in a
    // C++ Vector that never shrinks. Long-running sessions accumulate hundreds
    // of MB of dead capacity even after spans are flushed and nullified.
    const gPerf = globalThis.performance
    if (gPerf && typeof gPerf.clearMarks === 'function') {
      try {
        gPerf.clearMarks()
        gPerf.clearMeasures?.()
        gPerf.clearResourceTimings?.()
      } catch {
        // Non-critical — some environments may not support all methods
      }
    }
  }

  queue.complete()
  return terminal
}

async function* queryLoop(
  params: QueryParams,
  queue: TurnQueue,
): QueryStep<Terminal> {
  const runtime: QueryRuntime = {
    params,
    deps: params.deps ?? productionDeps(),
    config: buildQueryConfig(),
  }
  let state: TurnState = {
    messages: params.messages,
    toolUseContext: params.toolUseContext,
    progress: startTurn(params.maxOutputTokensOverride),
  }
  const budget = feature('TOKEN_BUDGET') ? createBudgetTracker() : null
  // This prefetch belongs to the entire user turn, even across retries.
  using memory = startRelevantMemoryPrefetch(
    state.messages,
    state.toolUseContext,
  )

  while (true) {
    const prefetch = prefetchTools(state)
    const request = yield* prepareRequest(runtime, state)
    if ('reason' in request) return request

    const response = yield* streamModel(runtime, request)
    if ('reason' in response) return response

    const next = response.toolUseBlocks.length
      ? yield* runToolTurn(runtime, request, response, queue, prefetch, memory)
      : yield* finishTurn(runtime, request, response.assistantMessages, budget)
    if ('reason' in next) return next
    state = next
  }
}
