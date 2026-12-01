import { describe, expect, test } from 'bun:test'
import { enqueueClientDispatch } from '../server/runtime-state.js'
import { createClientState } from '../server/types.js'
import { isControlPlaneMessage } from '../server/start-server.js'

describe('enqueueClientDispatch', () => {
  test('pipelined tasks run serially, not concurrently', async () => {
    const state = createClientState()
    const events: string[] = []
    let releaseFirst!: () => void

    const first = enqueueClientDispatch(state, async () => {
      events.push('first:start')
      await new Promise<void>(resolve => {
        releaseFirst = resolve
      })
      events.push('first:end')
    })
    const second = enqueueClientDispatch(state, async () => {
      events.push('second:start')
    })

    // Give the first task a chance to start before releasing it.
    await Promise.resolve()
    expect(events).toEqual(['first:start'])

    releaseFirst()
    await Promise.all([first, second])
    expect(events).toEqual(['first:start', 'first:end', 'second:start'])
  })

  test('the single pendingJsonRpc slot is never clobbered', async () => {
    // Regression: node-ws does not await async onMessage handlers. Two
    // pipelined requests used to overwrite each other's slot, producing an
    // empty `{}` response for id 1 and no response at all for id 2.
    const state = createClientState()
    const observed: Array<string | number | null> = []
    let releaseFirst!: () => void

    const request = (id: number) =>
      enqueueClientDispatch(state, async () => {
        state.pendingJsonRpc = { id, responseType: `response_${id}` }
        observed.push(state.pendingJsonRpc.id)
        await new Promise<void>(resolve => {
          if (id === 1) releaseFirst = resolve
          else resolve()
        })
        // Simulate send() consuming the response before the slot is cleared.
        observed.push(state.pendingJsonRpc?.id ?? null)
        state.pendingJsonRpc = null
      })

    const first = request(1)
    const second = request(2)
    await Promise.resolve()
    releaseFirst()
    await Promise.all([first, second])

    expect(observed).toEqual([1, 1, 2, 2])
  })

  test('a rejected task does not block later tasks', async () => {
    const state = createClientState()
    const first = enqueueClientDispatch(state, async () => {
      throw new Error('boom')
    })
    const second = enqueueClientDispatch(state, async () => 'ok')

    expect(await first.catch((error: Error) => error.message)).toBe('boom')
    expect(await second).toBe('ok')
  })
})

describe('isControlPlaneMessage', () => {
  test('legacy permission_response and cancel bypass the queue', () => {
    expect(
      isControlPlaneMessage({ type: 'permission_response', payload: {} }),
    ).toBe(true)
    expect(isControlPlaneMessage({ type: 'cancel' })).toBe(true)
    expect(isControlPlaneMessage({ type: 'prompt', payload: {} })).toBe(false)
    expect(isControlPlaneMessage({ type: 'new_session', payload: {} })).toBe(
      false,
    )
    expect(isControlPlaneMessage(null)).toBe(false)
    expect(isControlPlaneMessage('prompt')).toBe(false)
    // Stateless keepalive must not sit behind a long prompt.
    expect(isControlPlaneMessage({ type: 'ping' })).toBe(true)
  })

  test('JSON-RPC cancel methods bypass the queue', () => {
    expect(
      isControlPlaneMessage({ jsonrpc: '2.0', method: 'session/cancel' }),
    ).toBe(true)
    expect(
      isControlPlaneMessage({
        jsonrpc: '2.0',
        method: '$/cancel_request',
        params: {},
      }),
    ).toBe(true)
    expect(
      isControlPlaneMessage({ jsonrpc: '2.0', method: 'session/prompt' }),
    ).toBe(false)
  })

  test('regression: a queued permission_response is not starved by a long prompt', async () => {
    // Without the queue bypass, handlePrompt awaits connection.prompt(...),
    // whose requestPermission resolves only via a permission_response that
    // would itself be queued behind the prompt — a deadlock.
    const state = createClientState()
    const events: string[] = []
    let releasePrompt!: () => void

    // Enqueue a long-running "prompt" task.
    const prompt = enqueueClientDispatch(state, async () => {
      events.push('prompt:start')
      await new Promise<void>(resolve => {
        releasePrompt = resolve
      })
      events.push('prompt:end')
    })

    // Permission response arrives while the prompt is still running.
    const permissionResponse = { type: 'permission_response', payload: {} }
    const runsImmediately = isControlPlaneMessage(permissionResponse)
    if (runsImmediately) {
      events.push('permission:resolved')
    } else {
      enqueueClientDispatch(state, async () => {
        events.push('permission:resolved')
      })
    }

    // Let the queued prompt task get its first scheduling tick.
    await new Promise<void>(resolve => setTimeout(resolve, 0))

    // The bypassed permission response is processed even though the prompt
    // task has not finished, and the prompt has not been cancelled.
    expect(runsImmediately).toBe(true)
    expect(events).toContain('permission:resolved')
    expect(events).not.toContain('prompt:end')

    releasePrompt()
    await prompt
    expect(events).toContain('prompt:start')
    expect(events).toContain('prompt:end')
    expect(events.indexOf('permission:resolved')).toBeLessThan(
      events.indexOf('prompt:end'),
    )
  })
})
