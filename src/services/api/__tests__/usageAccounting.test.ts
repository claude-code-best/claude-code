import { describe, expect, test } from 'bun:test'
import { feature } from 'bun:bundle'
import type { BetaUsage } from '@anthropic-ai/sdk/resources/beta/messages/messages.mjs'
import { EMPTY_USAGE } from '@ant/model-provider/types'
import { StreamUsage } from '../../../query/streamUsage.js'
import { accumulateUsage, updateUsage } from '../usageAccounting.js'

const initial = {
  input_tokens: 100,
  cache_read_input_tokens: 32,
  cache_creation_input_tokens: 30,
  output_tokens: 2,
  cache_creation: {
    ephemeral_1h_input_tokens: 22,
    ephemeral_5m_input_tokens: 8,
  },
  server_tool_use: { web_fetch_requests: 2, web_search_requests: 1 },
  iterations: null,
  inference_geo: null,
  speed: 'fast',
  service_tier: null,
} satisfies BetaUsage

const delta = {
  input_tokens: 0,
  cache_read_input_tokens: null,
  cache_creation_input_tokens: 0,
  output_tokens: 28,
  iterations: null,
  server_tool_use: null,
}

describe('stream usage accounting', () => {
  test('retains input counts and replaces cumulative output within a message', () => {
    const start = updateUsage(EMPTY_USAGE, initial)
    const updated = updateUsage(start, delta)
    expect(updated).toEqual({ ...start, output_tokens: 28 })
    expect(updated.cache_creation).toEqual(initial.cache_creation)
    expect(updated.server_tool_use).toEqual(initial.server_tool_use)
    expect(updated.speed).toBe('fast')
    expect(updateUsage(updated, delta)).toEqual(updated)
    expect(start.output_tokens).toBe(2)
    expect(updateUsage(updated, undefined)).toEqual(updated)
  })

  test('sums tool and TTL counts across turns and uses the most recent metadata', () => {
    const first = updateUsage(EMPTY_USAGE, initial)
    const next = { ...first, service_tier: 'priority', speed: 'standard' }
    const totals = accumulateUsage(first, next)
    expect(totals).toMatchObject({
      input_tokens: 200,
      cache_read_input_tokens: 64,
      cache_creation_input_tokens: 60,
      output_tokens: 4,
      server_tool_use: { web_fetch_requests: 4, web_search_requests: 2 },
      cache_creation: {
        ephemeral_1h_input_tokens: 44,
        ephemeral_5m_input_tokens: 16,
      },
      service_tier: 'priority',
      speed: 'standard',
    })
  })

  test('only records deleted tokens when cache editing is enabled', () => {
    const start = updateUsage(EMPTY_USAGE, {
      ...initial,
      cache_deleted_input_tokens: 9,
    })
    const final = updateUsage(start, {
      ...delta,
      cache_deleted_input_tokens: 0,
    })
    const totals = accumulateUsage(final, final)
    if (feature('CACHED_MICROCOMPACT')) {
      expect(totals.cache_deleted_input_tokens).toBe(18)
    } else {
      expect(totals).not.toHaveProperty('cache_deleted_input_tokens')
    }
  })

  test('the query tracker commits usage once at message_stop', () => {
    const tracker = new StreamUsage(EMPTY_USAGE)
    tracker.record({
      type: 'message_start',
      message: {
        id: 'fixture',
        role: 'assistant',
        model: 'fixture',
        type: 'message',
        container: null,
        context_management: null,
        stop_reason: null,
        stop_sequence: null,
        content: [],
        usage: initial,
      },
    })
    for (const output_tokens of [10, 20, 28]) {
      tracker.record({
        type: 'message_delta',
        context_management: null,
        delta: {
          container: null,
          stop_reason: 'end_turn',
          stop_sequence: null,
        },
        usage: { ...delta, output_tokens },
      })
    }
    expect(tracker.total).toBe(EMPTY_USAGE)
    tracker.record({ type: 'message_stop' })
    expect(tracker.total.output_tokens).toBe(28)
    expect(tracker.total.input_tokens).toBe(100)
    expect(tracker.stopReason).toBe('end_turn')
  })
})
