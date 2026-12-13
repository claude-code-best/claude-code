import { describe, expect, test } from 'bun:test'
import type { Message, UserMessage } from '../../../types/message.js'
import { projectForkPrompt } from '../agentTranscript.js'
import { stopHookStatus } from '../stopHookStatus.js'

const uuid = '00000000-0000-4000-a000-000000000001'
const result = {
  type: 'tool_result',
  tool_use_id: 'tool',
  content: 'ok',
} as const
const carrier: UserMessage = {
  type: 'user',
  uuid,
  message: {
    content: [
      result,
      {
        type: 'text',
        text: '<fork-boilerplate>internal</fork-boilerplate>prompt',
      },
    ],
  },
}
const bubble: UserMessage = {
  type: 'user',
  uuid,
  message: { content: [{ type: 'text', text: 'prompt' }] },
}

describe('projectForkPrompt', () => {
  test('preserves tool results, removes the wrapper and leaves history untouched', () => {
    const history = [carrier]
    const view = projectForkPrompt(history, 'prompt', () => bubble)
    expect(view[0]?.message?.content).toEqual([result])
    expect(view[1]).toBe(bubble)
    expect(history).toHaveLength(1)
    expect(carrier.message.content).toHaveLength(2)
  })
  test('does not insert a second prompt when one is already present', () => {
    const view = projectForkPrompt([bubble, carrier], ' prompt ', () => {
      throw new Error('duplicate prompt')
    })
    expect(view).toHaveLength(2)
    expect(view[0]).toBe(bubble)
    expect(view[1]?.message?.content).toEqual([result])
  })
  test('inserts after the last tool use if the carrier was trimmed', () => {
    const call: Message = {
      uuid,
      type: 'assistant',
      message: {
        content: [{ type: 'tool_use', id: 'tool', name: 'Task', input: {} }],
      },
    }
    const end: Message = { uuid, type: 'system' }
    expect(
      projectForkPrompt([call, call, end], 'prompt', () => bubble),
    ).toEqual([call, call, bubble, end])
  })
})

describe('stopHookStatus', () => {
  function hook(id: string, statusMessage?: string): Message {
    return {
      type: 'progress',
      uuid,
      toolUseID: id,
      data: {
        type: 'hook_progress',
        hookEvent: 'SubagentStop',
        command: 'local',
        statusMessage,
      },
    }
  }
  const done: Message = {
    type: 'attachment',
    uuid,
    attachment: {
      type: 'hook_success',
      hookEvent: 'SubagentStop',
      toolUseID: 'b',
      addedNames: [],
      addedLines: [],
      removedNames: [],
    },
  }
  test('counts completions only for the latest run and hides the completed run', () => {
    const history = [hook('a', 'before'), hook('b'), hook('b'), done]
    expect(stopHookStatus(history)).toBe('running stop hooks… 1/2')
    expect(stopHookStatus(history, cmd => cmd)).toBe(
      "running subagent stop hook 'local'… 1/2",
    )
    expect(
      stopHookStatus([
        ...history,
        { type: 'system', uuid, subtype: 'stop_hook_summary', toolUseID: 'b' },
      ]),
    ).toBeNull()
  })
  test('custom status takes precedence over the command label', () => {
    expect(stopHookStatus([hook('b', 'Saving')], cmd => cmd)).toBe('Saving…')
    expect(stopHookStatus([hook('b'), hook('b', 'Saving'), done])).toBe(
      'Saving… 1/2',
    )
    expect(stopHookStatus([hook('b')])).toBe('running subagent stop hook')
  })
  test('unrelated events do not activate the stop spinner', () => {
    expect(
      stopHookStatus([
        { type: 'progress', uuid },
        {
          type: 'progress',
          uuid,
          data: { type: 'hook_progress', hookEvent: 'Start' },
        },
      ]),
    ).toBeNull()
  })
})
