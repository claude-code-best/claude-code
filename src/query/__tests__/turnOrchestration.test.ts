import { describe, expect, test } from 'bun:test'
import { randomUUID } from 'node:crypto'
import { TurnTranscript } from '../../application/query/transcript.js'
import { TurnQueue } from '../../application/query/turnQueue.js'
import {
  forModelRequest,
  forObserver,
  getToolBlocks,
  projectToolSummary,
} from '../../application/query/messageProjection.js'
import type { Message, AssistantMessage } from '../../types/message.js'
import type { QueuedCommand } from '../../types/textInputTypes.js'
import { asAgentId } from '../../types/ids.js'

const user = (): Message => ({
  type: 'user',
  uuid: randomUUID(),
  message: { content: 'hello' },
})
const assistant = (): AssistantMessage => ({
  type: 'assistant',
  uuid: randomUUID(),
  message: {
    content: [
      { type: 'text', text: 'progress' },
      { type: 'tool_use', id: 'a', name: 'Read', input: { file: 'a' } },
      { type: 'tool_use', id: 'b', name: 'Read', input: { file: 'b' } },
    ],
  },
})

describe('query projections', () => {
  test('strips heavy user payloads from the request only', () => {
    const original = Object.freeze({
      ...user(),
      toolUseResult: { data: 'raw' },
    })
    const other = assistant()
    const projected = forModelRequest([original, other])
    expect(projected[0]).not.toHaveProperty('toolUseResult')
    expect(original.toolUseResult).toEqual({ data: 'raw' })
    expect(projected[1]).toBe(other)
  })

  test('adds compatibility fields to the observer without rewriting prompt input', () => {
    const message = assistant()
    const overwritten = forObserver(message, () => ({
      backfillObservableInput(input) {
        input.file = '/absolute/path'
      },
    }))
    expect(overwritten).toBe(message)
    const observed = forObserver(message, () => ({
      backfillObservableInput(input) {
        input.extra = true
      },
    }))
    expect(getToolBlocks(observed)[0]?.input).toEqual({
      file: 'a',
      extra: true,
    })
    expect(getToolBlocks(message)[0]?.input).toEqual({ file: 'a' })
  })

  test('matches the first result in invocation order and keeps missing results null', () => {
    const message = assistant()
    const results: Message[] = [
      {
        ...user(),
        message: {
          content: [
            { type: 'tool_result', tool_use_id: 'b', content: 'first' },
            { type: 'tool_result', tool_use_id: 'b', content: 'second' },
          ],
        },
      },
    ]
    expect(
      projectToolSummary(getToolBlocks(message), results, message),
    ).toEqual({
      lastAssistantText: 'progress',
      tools: [
        { name: 'Read', input: { file: 'a' }, output: null },
        { name: 'Read', input: { file: 'b' }, output: 'first' },
      ],
    })
  })
})

describe('transcript lifecycle', () => {
  test('persists input and preserved tail before compact and truncates both stores', async () => {
    const first = user()
    const second = assistant()
    const store = [first, second]
    const ops: string[] = []
    const transcript = new TurnTranscript(store, {
      record: async messages => {
        ops.push('write-' + messages.length)
      },
      remove: async () => {
        throw Error('unexpected rollback')
      },
      reportError: error => {
        throw error
      },
      eager: () => true,
      bare: () => false,
      flush: async () => {
        ops.push('flush')
      },
    })
    await transcript.persistInput()
    const boundary: Message = {
      type: 'system',
      subtype: 'compact_boundary',
      uuid: randomUUID(),
    }
    await transcript.recordMessage(boundary, store, first.uuid)
    store.push(boundary)
    transcript.compact(store)
    await transcript.flush()
    expect(store).toEqual([boundary])
    expect(transcript.messages).toEqual([boundary])
    expect(ops).toEqual(['write-2', 'flush', 'write-1', 'write-3', 'flush'])
  })

  test('bare input and streamed assistant do not await deferred writes', async () => {
    let writes = 0
    const pending = Promise.withResolvers<void>()
    const transcript = new TurnTranscript([user()], {
      record: () => {
        writes++
        return pending.promise
      },
      remove: async () => {
        throw Error('unexpected rollback')
      },
      reportError: error => {
        throw error
      },
      eager: () => true,
      bare: () => true,
      flush: async () => {
        throw Error('unexpected flush')
      },
    })
    try {
      await transcript.persistInput()
      await transcript.recordMessage(assistant(), [])
      transcript.recordAuxiliary({ type: 'progress', uuid: randomUUID() })
      expect(writes).toBe(3)
      expect(transcript.messages).toHaveLength(3)
    } finally {
      pending.resolve()
    }
  })

  test('rollback waits for streaming writes and recognizes cloned fragments by UUID', async () => {
    const store = [user()]
    const partial = assistant()
    const pending = Promise.withResolvers<void>()
    const ops: string[] = []
    const transcript = new TurnTranscript(store, {
      record: () => pending.promise,
      eager: () => false,
      bare: () => false,
      reportError: error => {
        throw error
      },
      flush: async () => {
        ops.push('flush')
      },
      remove: async uuid => {
        ops.push(uuid)
      },
    })
    await transcript.recordMessage(partial, store)
    store.push(partial)
    const rollback = transcript.discardAssistant(store, { ...partial })
    await Promise.resolve()
    expect(ops).toEqual([])
    pending.resolve()
    await rollback
    await transcript.discardAssistant(store, partial)
    expect(ops).toEqual(['flush', partial.uuid])
    expect(store).toHaveLength(1)
    expect(transcript.messages).toEqual(store)
  })

  test('disabled persistence keeps just conversation messages in the snapshot', async () => {
    const transcript = new TurnTranscript([user()])
    await transcript.recordMessage(assistant(), [])
    transcript.recordAuxiliary({ type: 'attachment', uuid: randomUUID() })
    expect(transcript.messages).toHaveLength(2)
  })
})

describe('queue ownership', () => {
  test('filters foreign notifications and slash commands, then removes managed work first', async () => {
    const agent = asAgentId('agent')
    const ordinary: QueuedCommand = {
      mode: 'prompt',
      value: 'ordinary',
      uuid: randomUUID(),
    }
    const managed: QueuedCommand = {
      mode: 'task-notification',
      value: 'owned',
      uuid: randomUUID(),
    }
    const addressed: QueuedCommand = {
      mode: 'task-notification',
      agentId: agent,
      value: 'addressed',
    }
    const commands: QueuedCommand[] = [
      ordinary,
      managed,
      addressed,
      { ...ordinary, agentId: agent },
      { mode: 'prompt', value: '/exit' },
    ]
    const removed: QueuedCommand[] = []
    const notifications: string[] = []
    const priorities: string[] = []
    const queue = new TurnQueue({
      snapshot(priority) {
        priorities.push(priority)
        return commands
      },
      isSlashCommand: command => command.value === '/exit',
      claim: async eligible => ({
        staleCommands: [],
        claimedCommands: eligible.filter(item => item === managed),
        attachmentCommands: eligible,
      }),
      remove: batch => removed.push(...batch),
      notify: (uuid, state) => notifications.push(state + '-' + uuid),
      enqueue: () => {},
      finalize: async ({ outcome, commands }) => {
        expect(outcome.type).toBe('completed')
        expect(commands).toEqual([managed])
        return []
      },
    })
    const main = await queue.claim('sdk', undefined, false)
    expect(main.commands).toEqual([ordinary, managed])
    expect(removed).toEqual([managed])
    main.acknowledge()
    expect(removed).toEqual([managed, ordinary])
    const sub = await queue.claim('agent:child', agent, true)
    expect(sub.commands).toEqual([addressed])
    expect(priorities).toEqual(['next', 'later'])
    await queue.finalize({ reason: 'completed' })
    queue.complete()
    expect(notifications).toEqual([
      'started-' + managed.uuid,
      'started-' + ordinary.uuid,
      'completed-' + managed.uuid,
      'completed-' + ordinary.uuid,
    ])
  })
})
