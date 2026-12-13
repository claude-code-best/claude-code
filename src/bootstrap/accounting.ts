import sumBy from 'lodash-es/sumBy.js'
import type { ModelUsage } from 'src/entrypoints/agentSdkTypes.js'
import type { SessionState } from './sessionState.js'
import type { RuntimePorts } from 'src/core/ports/runtime.js'
type State = Pick<
  SessionState,
  | 'hasUnknownModelCost'
  | 'modelUsage'
  | 'promptId'
  | 'startTime'
  | 'totalAPIDuration'
  | 'totalAPIDurationWithoutRetries'
  | 'totalCostUSD'
  | 'totalLinesAdded'
  | 'totalLinesRemoved'
  | 'totalToolDuration'
  | 'turnClassifierCount'
  | 'turnClassifierDurationMs'
  | 'turnHookCount'
  | 'turnHookDurationMs'
  | 'turnToolCount'
  | 'turnToolDurationMs'
>
export function createAccountingState(
  state: State,
  clock: RuntimePorts['clock'],
) {
  function addToTotalDurationState(
    duration: number,
    durationWithoutRetries: number,
  ): void {
    state.totalAPIDuration += duration
    state.totalAPIDurationWithoutRetries += durationWithoutRetries
  }

  function resetTotalDurationStateAndCost_FOR_TESTS_ONLY(): void {
    state.totalAPIDuration = 0
    state.totalAPIDurationWithoutRetries = 0
    state.totalCostUSD = 0
  }

  function addToTotalCostState(
    cost: number,
    modelUsage: ModelUsage,
    model: string,
  ): void {
    state.modelUsage[model] = modelUsage
    state.totalCostUSD += cost
  }

  function getTotalCostUSD(): number {
    return state.totalCostUSD
  }

  function getTotalAPIDuration(): number {
    return state.totalAPIDuration
  }

  function getTotalDuration(): number {
    return clock.nowMilliseconds() - state.startTime
  }

  function getTotalAPIDurationWithoutRetries(): number {
    return state.totalAPIDurationWithoutRetries
  }

  function getTotalToolDuration(): number {
    return state.totalToolDuration
  }

  function addToToolDuration(duration: number): void {
    state.totalToolDuration += duration
    state.turnToolDurationMs += duration
    state.turnToolCount++
  }

  function getTurnHookDurationMs(): number {
    return state.turnHookDurationMs
  }

  function addToTurnHookDuration(duration: number): void {
    state.turnHookDurationMs += duration
    state.turnHookCount++
  }

  function resetTurnHookDuration(): void {
    state.turnHookDurationMs = 0
    state.turnHookCount = 0
  }

  function getTurnHookCount(): number {
    return state.turnHookCount
  }

  function getTurnToolDurationMs(): number {
    return state.turnToolDurationMs
  }

  function resetTurnToolDuration(): void {
    state.turnToolDurationMs = 0
    state.turnToolCount = 0
  }

  function getTurnToolCount(): number {
    return state.turnToolCount
  }

  function getTurnClassifierDurationMs(): number {
    return state.turnClassifierDurationMs
  }

  function addToTurnClassifierDuration(duration: number): void {
    state.turnClassifierDurationMs += duration
    state.turnClassifierCount++
  }

  function resetTurnClassifierDuration(): void {
    state.turnClassifierDurationMs = 0
    state.turnClassifierCount = 0
  }

  function getTurnClassifierCount(): number {
    return state.turnClassifierCount
  }

  function addToTotalLinesChanged(added: number, removed: number): void {
    state.totalLinesAdded += added
    state.totalLinesRemoved += removed
  }

  function getTotalLinesAdded(): number {
    return state.totalLinesAdded
  }

  function getTotalLinesRemoved(): number {
    return state.totalLinesRemoved
  }

  function getTotalInputTokens(): number {
    return sumBy(Object.values(state.modelUsage), 'inputTokens')
  }

  function getTotalOutputTokens(): number {
    return sumBy(Object.values(state.modelUsage), 'outputTokens')
  }

  function getTotalCacheReadInputTokens(): number {
    return sumBy(Object.values(state.modelUsage), 'cacheReadInputTokens')
  }

  function getTotalCacheCreationInputTokens(): number {
    return sumBy(Object.values(state.modelUsage), 'cacheCreationInputTokens')
  }

  function getTotalWebSearchRequests(): number {
    return sumBy(Object.values(state.modelUsage), 'webSearchRequests')
  }

  let outputTokensAtTurnStart = 0
  let currentTurnTokenBudget: number | null = null
  function getTurnOutputTokens(): number {
    return getTotalOutputTokens() - outputTokensAtTurnStart
  }
  function getCurrentTurnTokenBudget(): number | null {
    return currentTurnTokenBudget
  }
  let budgetContinuationCount = 0
  function snapshotOutputTokensForTurn(budget: number | null): void {
    outputTokensAtTurnStart = getTotalOutputTokens()
    currentTurnTokenBudget = budget
    budgetContinuationCount = 0
  }
  function getBudgetContinuationCount(): number {
    return budgetContinuationCount
  }
  function incrementBudgetContinuationCount(): void {
    budgetContinuationCount++
  }

  function setHasUnknownModelCost(): void {
    state.hasUnknownModelCost = true
  }

  function hasUnknownModelCost(): boolean {
    return state.hasUnknownModelCost
  }

  function getModelUsage(): { [modelName: string]: ModelUsage } {
    return state.modelUsage
  }

  function getUsageForModel(model: string): ModelUsage | undefined {
    return state.modelUsage[model]
  }

  function resetCostState(): void {
    state.totalCostUSD = 0
    state.totalAPIDuration = 0
    state.totalAPIDurationWithoutRetries = 0
    state.totalToolDuration = 0
    state.startTime = clock.nowMilliseconds()
    state.totalLinesAdded = 0
    state.totalLinesRemoved = 0
    state.hasUnknownModelCost = false
    state.modelUsage = {}
    state.promptId = null
  }

  /**
   * Sets cost state values for session restore.
   * Called by restoreCostStateForSession in cost-tracker.ts.
   */
  function setCostStateForRestore({
    totalCostUSD,
    totalAPIDuration,
    totalAPIDurationWithoutRetries,
    totalToolDuration,
    totalLinesAdded,
    totalLinesRemoved,
    lastDuration,
    modelUsage,
  }: {
    totalCostUSD: number
    totalAPIDuration: number
    totalAPIDurationWithoutRetries: number
    totalToolDuration: number
    totalLinesAdded: number
    totalLinesRemoved: number
    lastDuration: number | undefined
    modelUsage: { [modelName: string]: ModelUsage } | undefined
  }): void {
    state.totalCostUSD = totalCostUSD
    state.totalAPIDuration = totalAPIDuration
    state.totalAPIDurationWithoutRetries = totalAPIDurationWithoutRetries
    state.totalToolDuration = totalToolDuration
    state.totalLinesAdded = totalLinesAdded
    state.totalLinesRemoved = totalLinesRemoved

    // Restore per-model usage breakdown
    if (modelUsage) {
      state.modelUsage = modelUsage
    }

    // Adjust startTime to make wall duration accumulate
    if (lastDuration) {
      state.startTime = clock.nowMilliseconds() - lastDuration
    }
  }

  return {
    addToTotalDurationState,
    resetTotalDurationStateAndCost_FOR_TESTS_ONLY,
    addToTotalCostState,
    getTotalCostUSD,
    getTotalAPIDuration,
    getTotalDuration,
    getTotalAPIDurationWithoutRetries,
    getTotalToolDuration,
    addToToolDuration,
    getTurnHookDurationMs,
    addToTurnHookDuration,
    resetTurnHookDuration,
    getTurnHookCount,
    getTurnToolDurationMs,
    resetTurnToolDuration,
    getTurnToolCount,
    getTurnClassifierDurationMs,
    addToTurnClassifierDuration,
    resetTurnClassifierDuration,
    getTurnClassifierCount,
    addToTotalLinesChanged,
    getTotalLinesAdded,
    getTotalLinesRemoved,
    getTotalInputTokens,
    getTotalOutputTokens,
    getTotalCacheReadInputTokens,
    getTotalCacheCreationInputTokens,
    getTotalWebSearchRequests,
    getTurnOutputTokens,
    getCurrentTurnTokenBudget,
    snapshotOutputTokensForTurn,
    getBudgetContinuationCount,
    incrementBudgetContinuationCount,
    setHasUnknownModelCost,
    hasUnknownModelCost,
    getModelUsage,
    getUsageForModel,
    resetCostState,
    setCostStateForRestore,
    reset() {
      outputTokensAtTurnStart = 0
      currentTurnTokenBudget = null
      budgetContinuationCount = 0
    },
  }
}
