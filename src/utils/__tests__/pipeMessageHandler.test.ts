import { strict as assert } from 'node:assert'
import { afterEach, describe, expect, test } from 'bun:test'
import { createPipeMessageHandler } from '../pipeMessageHandler.js'
import {
  clearPendingPipePermissions,
  getPipeRelay,
  isRelayMuted,
  setPipeRelay,
  tryRelayPipePermissionRequest,
} from '../pipePermissionRelay.js'
import {
  getPipeIpc,
  type PipeIpcState,
  type PipeMessage,
  type PipePermissionResponsePayload,
} from '../pipeTransport.js'

afterEach(() => {
  setPipeRelay(null)
  clearPendingPipePermissions()
})

function createSession(subIndex: number | null = 2) {
  let state: PipeIpcState = {
    ...getPipeIpc(null),
    role: subIndex === null ? 'main' : 'sub',
    subIndex,
  }
  const read = () => state
  const handle = createPipeMessageHandler({
    machineId: 'local',
    read,
    update: transform => {
      state = transform(state)
    },
    handleIncomingPrompt: content => content !== 'busy',
  })
  function peer(from: string) {
    const replies: PipeMessage[] = []
    return {
      replies,
      send: (message: PipeMessage) =>
        handle({ ...message, from }, reply => replies.push(reply)),
    }
  }
  return { read, peer }
}

function tryRequestPermission(seen: PipePermissionResponsePayload[]) {
  return tryRelayPipePermissionRequest(
    {
      tool: { name: 'Read' },
      toolUseID: 'tool-1',
      input: { file_path: 'example.ts' },
      description: 'Read example.ts',
      permissionPromptStartTimeMs: 1,
      permissionResult: { behavior: 'ask', message: 'Approve?' },
    },
    response => seen.push(response),
  )
}

function requestPermission(seen: PipePermissionResponsePayload[]): string {
  const id = tryRequestPermission(seen)
  assert.ok(id, 'Expected the attached peer to receive a permission request')
  return id
}

describe('pipe message handler', () => {
  test('delivers permission requests only to the attaching peer, including after another peer pings', () => {
    const { read, peer } = createSession()
    const owner = peer('owner')
    const visitor = peer('visitor')
    owner.send({ type: 'attach_request' })
    visitor.send({ type: 'ping' })
    visitor.send({ type: 'attach_request' })
    expect(read()).toMatchObject({ attachedBy: 'owner', displayRole: 'sub-2' })
    const replies: PipePermissionResponsePayload[] = []
    const requestId = requestPermission(replies)
    expect(requestId).toBeString()
    expect(owner.replies.map(m => m.type)).toEqual([
      'attach_accept',
      'permission_request',
    ])
    expect(visitor.replies.map(m => m.type)).toEqual(['pong', 'attach_reject'])
    owner.send({ type: 'detach' })
    expect(read()).toMatchObject({
      attachedBy: null,
      role: 'sub',
      displayRole: 'sub-2',
    })
    expect(getPipeRelay()).toBeNull()
    expect(replies).toEqual([
      {
        requestId,
        behavior: 'deny',
        feedback: 'Pipe detached before permission was resolved.',
      },
    ])
  })

  test('preserves local main role and restores it after a remote attachment', () => {
    const { read, peer } = createSession(null)
    const client = peer('other')
    client.send({ type: 'attach_request', meta: { machineId: 'local' } })
    client.send({ type: 'attach_request', meta: { machineId: 'remote' } })
    expect(client.replies.map(m => m.type)).toEqual([
      'attach_reject',
      'attach_accept',
    ])
    expect(read().attachedBy).toBe('other')
    client.send({ type: 'relay_mute' })
    expect(isRelayMuted()).toBe(true)
    expect(tryRequestPermission([])).toBeNull()
    client.send({ type: 'relay_unmute' })
    expect(isRelayMuted()).toBe(false)
    client.send({ type: 'detach' })
    expect(read()).toMatchObject({
      role: 'main',
      displayRole: 'main',
      attachedBy: null,
    })
  })

  test('ignores invalid decisions and resolves valid responses only once', () => {
    const owner = createSession().peer('owner')
    owner.send({ type: 'attach_request' })
    const seen: PipePermissionResponsePayload[] = []
    const requestId = requestPermission(seen)
    owner.send({ type: 'permission_response', data: '{' })
    owner.send({
      type: 'permission_response',
      data: JSON.stringify({
        requestId,
        behavior: 'allow',
        permissionUpdates: [{}],
      }),
    })
    expect(seen).toEqual([])
    const approval: PipePermissionResponsePayload = {
      requestId,
      behavior: 'allow',
      updatedInput: { file_path: 'ok.ts' },
      permissionUpdates: [],
      contentBlocks: [{ type: 'text', text: 'ok' }],
    }
    owner.send({ type: 'permission_response', data: JSON.stringify(approval) })
    owner.send({
      type: 'permission_cancel',
      data: JSON.stringify({ requestId }),
    })
    expect(seen).toEqual([approval])
    const next = requestPermission(seen)
    owner.send({
      type: 'permission_cancel',
      data: JSON.stringify({ requestId: next, reason: 'cancelled' }),
    })
    expect(seen.at(-1)).toEqual({
      requestId: next,
      behavior: 'deny',
      feedback: 'cancelled',
    })
  })

  test('acknowledges accepted prompts and reports a busy session', () => {
    const owner = createSession().peer('owner')
    owner.send({ type: 'attach_request' })
    owner.send({ type: 'prompt', data: 'hello' })
    owner.send({ type: 'prompt', data: 'busy' })
    expect(owner.replies.map(m => m.type)).toEqual([
      'attach_accept',
      'prompt_ack',
      'error',
    ])
  })
})
