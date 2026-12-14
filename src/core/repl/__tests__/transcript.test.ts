import { describe, expect, test } from 'bun:test'
import { summarizeRequests } from '../metrics.js'
import {
  appendTranscript,
  isConnectivityFailure,
  recentMessages,
  relayText,
} from '../transcript.js'

const tick = (parentToolUseID: string, kind = 'bash_progress', seq = 0) => ({
  type: 'progress',
  parentToolUseID,
  data: { type: kind, seq },
})
const isEphemeral = (kind: string) =>
  kind === 'bash_progress' || kind === 'mcp_progress'

describe('appendTranscript', () => {
  test('updates an ephemeral tick in place across other progress, preserving the old snapshot', () => {
    const first = tick('a')
    const second = tick('b')
    const third = tick('a', 'mcp_progress')
    const fourth = tick('a', 'agent_progress')
    const history = [first, second, third, fourth]
    const next = tick('a', 'bash_progress', 1)
    expect(appendTranscript(history, next, isEphemeral)).toEqual([
      next,
      second,
      third,
      fourth,
    ])
    expect(history[0]).toBe(first)
    expect(appendTranscript(history, fourth, isEphemeral)).toEqual([
      ...history,
      fourth,
    ])
  })
  test('never replaces earlier turns or malformed progress', () => {
    const tickA = tick('a')
    const history = [
      tickA,
      { type: 'assistant' },
      { type: 'progress', data: null },
    ]
    expect(appendTranscript(history, tickA, isEphemeral)).toEqual([
      ...history,
      tickA,
    ])
  })
  test('keeps progress bounded during long interleaved operations', () => {
    let history: ReturnType<typeof tick>[] = []
    for (let seq = 0; seq < 20_000; seq++)
      history = appendTranscript(
        history,
        tick(String(seq % 2), 'bash_progress', seq),
        isEphemeral,
      )
    expect(history.map(entry => entry.data.seq)).toEqual([19_998, 19_999])
  })
})

test('recentMessages keeps identity below the cap and retains the newest 500', () => {
  const list = Array.from({ length: 500 }, (_, i) => i)
  expect(recentMessages(list)).toBe(list)
  expect(recentMessages([...list, 500])).toEqual([...list.slice(1), 500])
})

test('relayText excludes tool payloads and accepts legacy string frames', () => {
  expect(relayText(' hello ')).toBe('hello')
  expect(
    relayText([
      ' one',
      null,
      { type: 'text', text: 'two ' },
      { type: 'tool_result', text: 'private' },
    ]),
  ).toBe('one\ntwo')
  expect(relayText([{ type: 'text', text: 1 }])).toBe('')
  expect(relayText(undefined)).toBe('')
})

test('isConnectivityFailure distinguishes connection issues from auth and rate limits', () => {
  for (const text of [
    'Connection error',
    'FETCH FAILED',
    'Network Error',
    'ENOTFOUND',
    'ECONNRESET',
    'ETIMEDOUT',
  ]) {
    expect(isConnectivityFailure('Error: ' + text)).toBe(true)
  }
  expect(isConnectivityFailure('Invalid API key')).toBe(false)
  expect(isConnectivityFailure('Rate limited')).toBe(false)
})

test('summarizeRequests aggregates per-request durations and token rates', () => {
  const single = {
    ttftMs: 10,
    firstTokenTime: 100,
    lastTokenTime: 1100,
    responseLengthBaseline: 100,
    endResponseLength: 180,
  }
  expect(summarizeRequests([])).toBeUndefined()
  expect(summarizeRequests([single])).toEqual({
    ttftMs: 10,
    otps: 20,
    isP50: false,
  })
  expect(
    summarizeRequests([single, { ...single, lastTokenTime: 100, ttftMs: 25 }]),
  ).toEqual({ ttftMs: 18, otps: 10, isP50: true })
  expect(
    summarizeRequests([
      single,
      { ...single, ttftMs: 9 },
      { ...single, ttftMs: 500 },
    ]),
  ).toEqual({ ttftMs: 10, otps: 20, isP50: true })
})
