import { strict as assert } from 'node:assert'
import type {
  PipeMessage,
  PipePermissionResponsePayload,
} from '../pipeTransport.js'
import { afterEach, describe, expect, test } from 'bun:test'
import {
  clearPendingPipePermissions,
  resolvePipePermissionResponse,
  tryRelayPipePermissionRequest,
  setPipeRelay,
} from '../pipePermissionRelay.js'

afterEach(() => {
  setPipeRelay(null)
  clearPendingPipePermissions()
})

function makeToolUseConfirm(): Parameters<
  typeof tryRelayPipePermissionRequest
>[0] {
  return {
    tool: { name: 'Bash' },
    description: 'Run command',
    input: { command: 'echo hello' },
    toolUseID: 'tool-1',
    permissionResult: { behavior: 'ask', message: 'Approve?' },
    permissionPromptStartTimeMs: 1,
  }
}

describe('pipe permission relay', () => {
  test('serializes permission requests through the active pipe sender', () => {
    const sent: PipeMessage[] = []
    setPipeRelay(message => {
      sent.push(message)
    })

    const requestId = tryRelayPipePermissionRequest(
      makeToolUseConfirm(),
      () => {},
    )

    expect(requestId).toBeString()
    expect(sent).toHaveLength(1)
    expect(sent[0].type).toBe('permission_request')
    const payload = JSON.parse(sent[0].data ?? '')
    expect(payload.requestId).toBe(requestId)
    expect(payload.toolName).toBe('Bash')
    expect(payload.input).toEqual({ command: 'echo hello' })
  })

  test('dispatches permission responses to the pending request handler', () => {
    setPipeRelay(() => {})
    const seen: PipePermissionResponsePayload[] = []
    const requestId = tryRelayPipePermissionRequest(
      makeToolUseConfirm(),
      payload => {
        seen.push(payload)
      },
    )

    expect(requestId).toBeString()
    assert.ok(requestId, 'Expected a request ID')
    const resolved = resolvePipePermissionResponse({
      requestId,
      behavior: 'allow',
      updatedInput: { command: 'echo ok' },
      permissionUpdates: [],
    })

    expect(resolved).toBe(true)
    expect(seen).toEqual([
      {
        requestId,
        behavior: 'allow',
        updatedInput: { command: 'echo ok' },
        permissionUpdates: [],
      },
    ])
  })
})
