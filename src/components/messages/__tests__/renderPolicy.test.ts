import { expect, test } from 'bun:test'
import { randomUUID } from 'node:crypto'
import type {
  AssistantMessage,
  GroupedToolUseMessage,
  RenderableMessage,
} from '../../../types/message.js'
import { buildMessageLookups } from '../../../utils/messages.js'
import {
  allToolsResolved,
  hasContentAfterIndex,
  isMessageStreaming,
  shouldAnimateMessage,
  shouldRenderStatically,
} from '../renderPolicy.js'

function tool(id: string): AssistantMessage {
  return {
    type: 'assistant',
    uuid: randomUUID(),
    message: { content: [{ type: 'tool_use', id, name: 'Demo', input: {} }] },
  }
}

test('a tool remains dynamic while input, execution, siblings or post hooks are pending', () => {
  const row = tool('first')
  const lookups = buildMessageLookups([], [])
  const siblings = new Set(['first', 'second'])
  const streaming = new Set(['first'])
  const running = new Set<string>()
  const isStatic = () =>
    shouldRenderStatically(row, streaming, running, siblings, 'prompt', lookups)

  expect(
    shouldRenderStatically(
      row,
      streaming,
      running,
      siblings,
      'transcript',
      lookups,
    ),
  ).toBe(true)
  expect(isStatic()).toBe(false)
  expect(shouldAnimateMessage(row, running)).toBe(false)
  streaming.clear()
  running.add('first')
  expect(shouldAnimateMessage(row, running)).toBe(true)
  expect(isStatic()).toBe(false)
  running.clear()
  lookups.resolvedToolUseIDs.add('first')
  expect(isStatic()).toBe(false)
  lookups.resolvedToolUseIDs.add('second')
  expect(isStatic()).toBe(true)
  lookups.inProgressHookCounts.set('first', new Map([['PostToolUse', 1]]))
  expect(isStatic()).toBe(false)
  lookups.resolvedHookCounts.set('first', new Map([['PostToolUse', 1]]))
  expect(isStatic()).toBe(true)
})

test('a group animates for one active member and freezes when all results arrived', () => {
  const first = tool('first')
  const group: GroupedToolUseMessage = {
    type: 'grouped_tool_use',
    uuid: randomUUID(),
    messages: [first, tool('second')],
    toolName: 'Demo',
    results: [],
    displayMessage: first,
  }
  const lookups = buildMessageLookups([], [])
  const active = new Set(['second'])
  const empty = new Set<string>()
  const isStatic = () =>
    shouldRenderStatically(group, empty, empty, empty, 'prompt', lookups)
  expect(shouldAnimateMessage(group, active)).toBe(true)
  expect(isMessageStreaming(group, active)).toBe(true)
  lookups.resolvedToolUseIDs.add('first')
  expect(isStatic()).toBe(false)
  lookups.resolvedToolUseIDs.add('second')
  expect(isStatic()).toBe(true)
  expect(allToolsResolved(group, lookups.resolvedToolUseIDs)).toBe(true)
})

test('server calls use their own resolution status', () => {
  const message: AssistantMessage = {
    type: 'assistant',
    uuid: randomUUID(),
    message: {
      content: [
        {
          type: 'server_tool_use',
          name: 'web_search',
          id: 'remote',
          input: {},
        },
      ],
    },
  }
  const lookups = buildMessageLookups([], [])
  const empty = new Set<string>()
  const isStatic = () =>
    shouldRenderStatically(message, empty, empty, empty, 'prompt', lookups)
  expect(isStatic()).toBe(false)
  lookups.resolvedToolUseIDs.add('remote')
  expect(isStatic()).toBe(true)
})

test('hidden tool results, system events and partial calls do not end a collapsed read', () => {
  const messages: RenderableMessage[] = [
    tool('first'),
    { type: 'system', uuid: randomUUID() },
    {
      type: 'user',
      uuid: randomUUID(),
      message: {
        content: [{ type: 'tool_result', tool_use_id: 'first', content: 'ok' }],
      },
    },
    tool('second'),
  ]
  const active = new Set(['second'])
  expect(hasContentAfterIndex(messages, 0, [], active)).toBe(false)
  active.clear()
  expect(hasContentAfterIndex(messages, 0, [], active)).toBe(true)
})
