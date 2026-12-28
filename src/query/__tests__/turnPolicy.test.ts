import { describe, expect, test } from 'bun:test'
import {
  advanceTurn,
  decideOutputRetry,
  getAutonomyTurnOutcome,
  remainingAfterCompact,
  startTurn,
  exceededTurnLimit,
} from '../../core/query/turnPolicy.js'
import { queryLimit } from '../../core/query/limits.js'

describe('query continuation policy', () => {
  test('escalation applies to one request and explicit caps skip escalation', () => {
    const first = startTurn()
    expect(decideOutputRetry(first, true)).toEqual({
      reason: 'max_output_tokens_escalate',
    })
    expect(decideOutputRetry(startTurn(4000), true)).toEqual({
      reason: 'max_output_tokens_recovery',
      attempt: 1,
    })
    const escalated = advanceTurn(first, {
      reason: 'max_output_tokens_escalate',
      limit: 64000,
    })
    expect(escalated.maxOutputTokensOverride).toBe(64000)
    expect(decideOutputRetry(escalated, true)).toEqual({
      reason: 'max_output_tokens_recovery',
      attempt: 1,
    })
    expect(first.maxOutputTokensOverride).toBeUndefined()
  })

  test('continues three truncated responses without consuming a tool turn', () => {
    let state = startTurn(42)
    for (const attempt of [1, 2, 3]) {
      const decision = decideOutputRetry(state, false)
      if (decision?.reason !== 'max_output_tokens_recovery')
        throw Error('missing continuation')
      expect(decision.attempt).toBe(attempt)
      state = advanceTurn(state, decision)
      expect(state.turnCount).toBe(1)
      expect(state.maxOutputTokensOverride).toBeUndefined()
    }
    expect(decideOutputRetry(state, false)).toBeUndefined()
    expect(
      advanceTurn(state, { reason: 'next_turn' }).maxOutputTokensRecoveryCount,
    ).toBe(0)
  })

  test('stop-hook retries retain the reactive guard until a new tool turn', () => {
    const compacted = advanceTurn(startTurn(), {
      reason: 'reactive_compact_retry',
    })
    const blocked = advanceTurn(compacted, { reason: 'stop_hook_blocking' })
    expect(blocked.hasAttemptedReactiveCompact).toBeTrue()
    expect(blocked.stopHookActive).toBeTrue()
    const tools = advanceTurn(blocked, { reason: 'next_turn' })
    expect(tools.hasAttemptedReactiveCompact).toBeFalse()
    expect(tools.stopHookActive).toBeTrue()
    expect(tools.turnCount).toBe(2)
    const nudged = advanceTurn(blocked, { reason: 'token_budget_continuation' })
    expect(nudged.stopHookActive).toBeUndefined()
    expect(nudged.hasAttemptedReactiveCompact).toBeFalse()
    expect(nudged.turnCount).toBe(1)
    expect(
      advanceTurn(compacted, { reason: 'collapse_drain_retry', committed: 3 })
        .transition,
    ).toEqual({ reason: 'collapse_drain_retry', committed: 3 })
  })

  test('max turns is inclusive and zero disables the cap', () => {
    expect(exceededTurnLimit(1, 2)).toBeUndefined()
    expect(exceededTurnLimit(2, 2)).toEqual({
      type: 'max_turns_reached',
      maxTurns: 2,
      turnCount: 3,
    })
    expect(exceededTurnLimit(1, 0)).toBeUndefined()
    expect(exceededTurnLimit(1)).toBeUndefined()
  })

  test('task budget tracks successive compacted windows and clamps at zero', () => {
    const remaining = remainingAfterCompact(1000, undefined, 750)
    expect(remaining).toBe(250)
    expect(remainingAfterCompact(1000, remaining, 230)).toBe(20)
    expect(remainingAfterCompact(1000, remaining, 300)).toBe(0)
    expect(remainingAfterCompact(1000, 0, 10)).toBe(0)
  })

  test('budget wins simultaneous limits and structured retries count this submission only', () => {
    const structuredOutput = { calls: 5, maxRetries: 5 }
    expect(queryLimit({ budget: 2, totalCost: 2, structuredOutput })).toEqual({
      subtype: 'error_max_budget_usd',
      budget: 2,
    })
    expect(queryLimit({ budget: 2, totalCost: 1, structuredOutput })).toEqual({
      subtype: 'error_max_structured_output_retries',
      retries: 5,
    })
    expect(
      queryLimit({
        budget: 2,
        totalCost: 1,
        structuredOutput: { calls: 4, maxRetries: 5 },
      }),
    ).toBeUndefined()
    expect(queryLimit({ budget: 0, totalCost: 0 })?.subtype).toBe(
      'error_max_budget_usd',
    )
  })

  test('autonomous commands distinguish early return, interruption and provider failure', () => {
    expect(getAutonomyTurnOutcome()).toEqual({ type: 'cancelled' })
    expect(getAutonomyTurnOutcome({ reason: 'aborted_streaming' })).toEqual({
      type: 'cancelled',
    })
    expect(getAutonomyTurnOutcome({ reason: 'aborted_tools' })).toEqual({
      type: 'cancelled',
    })
    expect(
      getAutonomyTurnOutcome({ reason: 'model_error', error: 'rejected' }),
    ).toEqual({ type: 'failed', error: 'rejected' })
    expect(
      getAutonomyTurnOutcome({ reason: 'max_turns', turnCount: 3 }).type,
    ).toBe('failed')
    expect(getAutonomyTurnOutcome({ reason: 'completed' })).toEqual({
      type: 'completed',
    })
  })
})
