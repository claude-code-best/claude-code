import type { Continue, Terminal } from './transitions.js'

export type TurnProgress = Readonly<{
  turnCount: number
  maxOutputTokensRecoveryCount: number
  hasAttemptedReactiveCompact: boolean
  maxOutputTokensOverride: number | undefined
  stopHookActive: boolean | undefined
  transition: Continue | undefined
}>

export function startTurn(maxOutputTokensOverride?: number): TurnProgress {
  return {
    turnCount: 1,
    maxOutputTokensRecoveryCount: 0,
    hasAttemptedReactiveCompact: false,
    maxOutputTokensOverride,
    stopHookActive: undefined,
    transition: undefined,
  }
}

// A larger cap retries the same request. Recovery adds an instruction to the
// conversation and starts a new request. Neither one consumes a tool turn.
export function decideOutputRetry(
  progress: TurnProgress,
  canEscalate: boolean,
):
  | Extract<
      Continue,
      { reason: 'max_output_tokens_escalate' | 'max_output_tokens_recovery' }
    >
  | undefined {
  if (canEscalate && progress.maxOutputTokensOverride === undefined) {
    return { reason: 'max_output_tokens_escalate' }
  }
  if (progress.maxOutputTokensRecoveryCount < 3) {
    return {
      reason: 'max_output_tokens_recovery',
      attempt: progress.maxOutputTokensRecoveryCount + 1,
    }
  }
  return undefined
}

export type TurnEvent =
  | Exclude<Continue, { reason: 'max_output_tokens_escalate' }>
  | { reason: 'max_output_tokens_escalate'; limit: number }

// The only place which determines what survives a query continuation.
// Hook blocks retain the reactive guard to prevent re-compaction loops.
export function advanceTurn(
  previous: TurnProgress,
  event: TurnEvent,
): TurnProgress {
  const progress = {
    ...previous,
    transition: event,
    maxOutputTokensOverride: undefined,
    stopHookActive: undefined,
  }
  switch (event.reason) {
    case 'collapse_drain_retry':
      return progress
    case 'reactive_compact_retry':
      return { ...progress, hasAttemptedReactiveCompact: true }
    case 'max_output_tokens_escalate':
      return { ...progress, maxOutputTokensOverride: event.limit }
    case 'max_output_tokens_recovery':
      return { ...progress, maxOutputTokensRecoveryCount: event.attempt }
    case 'stop_hook_blocking':
      return {
        ...progress,
        maxOutputTokensRecoveryCount: 0,
        stopHookActive: true,
      }
    case 'token_budget_continuation':
      return {
        ...progress,
        maxOutputTokensRecoveryCount: 0,
        hasAttemptedReactiveCompact: false,
      }
    case 'next_turn':
      return {
        ...progress,
        turnCount: previous.turnCount + 1,
        maxOutputTokensRecoveryCount: 0,
        hasAttemptedReactiveCompact: false,
        stopHookActive: previous.stopHookActive,
      }
  }
}

export function exceededTurnLimit(turnCount: number, maxTurns?: number) {
  // Both an omitted limit and a configured zero historically mean unlimited.
  if (maxTurns && turnCount + 1 > maxTurns) {
    return {
      type: 'max_turns_reached',
      maxTurns,
      turnCount: turnCount + 1,
    } as const
  }
  return undefined
}

export function remainingAfterCompact(
  total: number,
  remaining: number | undefined,
  contextTokens: number,
): number {
  return Math.max(0, (remaining ?? total) - contextTokens)
}

type TurnOutcome =
  | { type: 'completed' }
  | { type: 'cancelled' }
  | { type: 'failed'; error?: unknown; message?: string }

/** A generator closed by its consumer has no terminal and counts as cancelled. */
export function getAutonomyTurnOutcome(terminal?: Terminal): TurnOutcome {
  if (!terminal) return { type: 'cancelled' }
  switch (terminal.reason) {
    case 'completed':
      return { type: 'completed' }
    case 'aborted_streaming':
    case 'aborted_tools':
      return { type: 'cancelled' }
    case 'model_error':
      return { type: 'failed', error: terminal.error }
    default:
      return {
        type: 'failed',
        message: `query ended without successful completion: ${terminal.reason}`,
      }
  }
}
