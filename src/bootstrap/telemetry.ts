import type { Meter, MetricOptions } from '@opentelemetry/api'
import type { logs } from '@opentelemetry/api-logs'
import type { LoggerProvider } from '@opentelemetry/sdk-logs'
import type { MeterProvider } from '@opentelemetry/sdk-metrics'
import type { BasicTracerProvider } from '@opentelemetry/sdk-trace-base'
import type { AttributedCounter } from './sessionState.js'
import type { SessionState } from './sessionState.js'
import type { RuntimePorts } from 'src/core/ports/runtime.js'
type State = Pick<
  SessionState,
  | 'activeTimeCounter'
  | 'codeEditToolDecisionCounter'
  | 'commitCounter'
  | 'costCounter'
  | 'eventLogger'
  | 'inMemoryErrorLog'
  | 'locCounter'
  | 'loggerProvider'
  | 'meter'
  | 'meterProvider'
  | 'prCounter'
  | 'sessionCounter'
  | 'slowOperations'
  | 'statsStore'
  | 'tokenCounter'
  | 'tracerProvider'
>
export function createTelemetryState(
  state: State,
  clock: RuntimePorts['clock'],
  internal: RuntimePorts['internal'],
) {
  function getStatsStore(): {
    observe(name: string, value: number): void
  } | null {
    return state.statsStore
  }

  function setStatsStore(
    store: { observe(name: string, value: number): void } | null,
  ): void {
    state.statsStore = store
  }

  function setMeter(
    meter: Meter,
    createCounter: (name: string, options: MetricOptions) => AttributedCounter,
  ): void {
    state.meter = meter

    // Initialize all counters using the provided factory
    state.sessionCounter = createCounter('claude_code.session.count', {
      description: 'Count of CLI sessions started',
    })
    state.locCounter = createCounter('claude_code.lines_of_code.count', {
      description:
        "Count of lines of code modified, with the 'type' attribute indicating whether lines were added or removed",
    })
    state.prCounter = createCounter('claude_code.pull_request.count', {
      description: 'Number of pull requests created',
    })
    state.commitCounter = createCounter('claude_code.commit.count', {
      description: 'Number of git commits created',
    })
    state.costCounter = createCounter('claude_code.cost.usage', {
      description: 'Cost of the Claude Code session',
      unit: 'USD',
    })
    state.tokenCounter = createCounter('claude_code.token.usage', {
      description: 'Number of tokens used',
      unit: 'tokens',
    })
    state.codeEditToolDecisionCounter = createCounter(
      'claude_code.code_edit_tool.decision',
      {
        description:
          'Count of code editing tool permission decisions (accept/reject) for Edit, Write, and NotebookEdit tools',
      },
    )
    state.activeTimeCounter = createCounter('claude_code.active_time.total', {
      description: 'Total active time in seconds',
      unit: 's',
    })
  }

  function getMeter(): Meter | null {
    return state.meter
  }

  function getSessionCounter(): AttributedCounter | null {
    return state.sessionCounter
  }

  function getLocCounter(): AttributedCounter | null {
    return state.locCounter
  }

  function getPrCounter(): AttributedCounter | null {
    return state.prCounter
  }

  function getCommitCounter(): AttributedCounter | null {
    return state.commitCounter
  }

  function getCostCounter(): AttributedCounter | null {
    return state.costCounter
  }

  function getTokenCounter(): AttributedCounter | null {
    return state.tokenCounter
  }

  function getCodeEditToolDecisionCounter(): AttributedCounter | null {
    return state.codeEditToolDecisionCounter
  }

  function getActiveTimeCounter(): AttributedCounter | null {
    return state.activeTimeCounter
  }

  function getLoggerProvider(): LoggerProvider | null {
    return state.loggerProvider
  }

  function setLoggerProvider(provider: LoggerProvider | null): void {
    state.loggerProvider = provider
  }

  function getEventLogger(): ReturnType<typeof logs.getLogger> | null {
    return state.eventLogger
  }

  function setEventLogger(
    logger: ReturnType<typeof logs.getLogger> | null,
  ): void {
    state.eventLogger = logger
  }

  function getMeterProvider(): MeterProvider | null {
    return state.meterProvider
  }

  function setMeterProvider(provider: MeterProvider | null): void {
    state.meterProvider = provider
  }
  function getTracerProvider(): BasicTracerProvider | null {
    return state.tracerProvider
  }
  function setTracerProvider(provider: BasicTracerProvider | null): void {
    state.tracerProvider = provider
  }

  function addToInMemoryErrorLog(errorInfo: {
    error: string
    timestamp: string
  }): void {
    const MAX_IN_MEMORY_ERRORS = 100
    if (state.inMemoryErrorLog.length >= MAX_IN_MEMORY_ERRORS) {
      state.inMemoryErrorLog.shift() // Remove oldest error
    }
    state.inMemoryErrorLog.push(errorInfo)
  }

  // Slow operations tracking for dev bar
  const MAX_SLOW_OPERATIONS = 10
  const SLOW_OPERATION_TTL_MS = 10000

  function addSlowOperation(operation: string, durationMs: number): void {
    if (!internal()) return
    // Skip tracking for editor sessions (user editing a prompt file in $EDITOR)
    // These are intentionally slow since the user is drafting text
    if (operation.includes('exec') && operation.includes('claude-prompt-')) {
      return
    }
    const now = clock.nowMilliseconds()
    // Remove stale operations
    state.slowOperations = state.slowOperations.filter(
      op => now - op.timestamp < SLOW_OPERATION_TTL_MS,
    )
    // Add new operation
    state.slowOperations.push({ operation, durationMs, timestamp: now })
    // Keep only the most recent operations
    if (state.slowOperations.length > MAX_SLOW_OPERATIONS) {
      state.slowOperations = state.slowOperations.slice(-MAX_SLOW_OPERATIONS)
    }
  }

  const EMPTY_SLOW_OPERATIONS: ReadonlyArray<{
    operation: string
    durationMs: number
    timestamp: number
  }> = []

  function getSlowOperations(): ReadonlyArray<{
    operation: string
    durationMs: number
    timestamp: number
  }> {
    // Most common case: nothing tracked. Return a stable reference so the
    // caller's setState() can bail via Object.is instead of re-rendering at 2fps.
    if (state.slowOperations.length === 0) {
      return EMPTY_SLOW_OPERATIONS
    }
    const now = clock.nowMilliseconds()
    // Only allocate a new array when something actually expired; otherwise keep
    // the reference stable across polls while ops are still fresh.
    if (
      state.slowOperations.some(
        op => now - op.timestamp >= SLOW_OPERATION_TTL_MS,
      )
    ) {
      state.slowOperations = state.slowOperations.filter(
        op => now - op.timestamp < SLOW_OPERATION_TTL_MS,
      )
      if (state.slowOperations.length === 0) {
        return EMPTY_SLOW_OPERATIONS
      }
    }
    // Safe to return directly: addSlowOperation() reassigns state.slowOperations
    // before pushing, so the array held in React state is never mutated.
    return state.slowOperations
  }

  return {
    getStatsStore,
    setStatsStore,
    setMeter,
    getMeter,
    getSessionCounter,
    getLocCounter,
    getPrCounter,
    getCommitCounter,
    getCostCounter,
    getTokenCounter,
    getCodeEditToolDecisionCounter,
    getActiveTimeCounter,
    getLoggerProvider,
    setLoggerProvider,
    getEventLogger,
    setEventLogger,
    getMeterProvider,
    setMeterProvider,
    getTracerProvider,
    setTracerProvider,
    addToInMemoryErrorLog,
    addSlowOperation,
    getSlowOperations,
  }
}
