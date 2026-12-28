import { describe, expect, test } from 'bun:test'
import type { AssistantMessage, Message } from 'src/types/message.js'
import type { ShellProgress } from 'src/types/tools.js'
import {
  isAgentMessage,
  isShellProgress,
  progressBlocks,
  progressTokens,
} from '../toolProgress.js'

const id = '00000000-0000-4000-a000-000000000001'

describe('isShellProgress', () => {
  const shell = {
    type: 'bash_progress',
    output: 'x',
    fullOutput: 'x',
    elapsedTimeSeconds: 1,
    totalLines: 1,
  } satisfies ShellProgress
  test('accepts both backends with optional background and timeout data', () => {
    expect(isShellProgress(shell)).toBe(true)
    expect(
      isShellProgress({
        ...shell,
        type: 'powershell_progress',
        totalBytes: 2,
        taskId: 'a',
        timeoutMs: 80,
      }),
    ).toBe(true)
  })
  test('rejects unrelated and malformed frames', () => {
    for (const frame of [
      null,
      3,
      {},
      { type: 'bash_progress' },
      { ...shell, type: 'agent_progress' },
      { ...shell, totalBytes: '1' },
      { ...shell, taskId: 4 },
    ]) {
      expect(isShellProgress(frame)).toBe(false)
    }
  })
})

describe('progress projection', () => {
  const message: AssistantMessage = {
    uuid: id,
    type: 'assistant',
    message: {
      content: [{ type: 'tool_use', id: 'a', name: 'Read', input: {} }],
    },
  }
  test('accepts only conversational messages with a payload', () => {
    expect(isAgentMessage(message)).toBe(true)
    const missing: Message = { uuid: id, type: 'user' }
    expect(isAgentMessage(missing)).toBe(false)
    expect(isAgentMessage({ ...message, type: 'system' })).toBe(false)
  })
  test('handles string prompts without inventing tool calls', () => {
    expect(progressBlocks(message)[0]?.type).toBe('tool_use')
    expect(
      progressBlocks({ uuid: id, type: 'user', message: { content: 'hello' } }),
    ).toEqual([])
  })
  test('returns null for missing or invalid usage and counts both cache fields', () => {
    expect(progressTokens(message)).toBeNull()
    const frame = (usage: Record<string, unknown>) => ({
      ...message,
      message: { usage },
    })
    expect(
      progressTokens(frame({ input_tokens: '1', output_tokens: 2 })),
    ).toBeNull()
    expect(progressTokens(frame({ input_tokens: 1, output_tokens: 2 }))).toBe(3)
    expect(
      progressTokens(
        frame({
          input_tokens: 1,
          output_tokens: 2,
          cache_read_input_tokens: 3,
          cache_creation_input_tokens: 4,
        }),
      ),
    ).toBe(10)
  })
})
