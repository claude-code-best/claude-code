import { describe, expect, test } from 'bun:test'
import { getDefaultAppState } from '../../../state/AppStateStore.js'
import { isHookEqual } from '../hookIdentity.js'
import { isHookEqual as settingsEqual } from '../hooksSettings.js'
import {
  addSessionHook,
  getSessionHookCallback,
  removeSessionHook,
} from '../sessionHooks.js'

describe('hook identity', () => {
  test('preserves the settings export and compares shell and condition independently of timeout', () => {
    expect(isHookEqual).toBe(settingsEqual)
    const hook = { type: 'command', command: 'check' } as const
    expect(isHookEqual(hook, { ...hook, shell: 'bash', timeout: 30 })).toBe(
      true,
    )
    expect(isHookEqual(hook, { ...hook, shell: 'powershell' })).toBe(false)
    expect(isHookEqual(hook, { ...hook, if: 'Read' })).toBe(false)
    expect(
      isHookEqual(
        { type: 'agent', prompt: 'x' },
        { type: 'prompt', prompt: 'x' },
      ),
    ).toBe(false)
    expect(
      isHookEqual(
        { type: 'http', url: 'https://example.com' },
        { type: 'http', url: 'https://example.com', if: 'Read' },
      ),
    ).toBe(false)
    expect(isHookEqual({ type: 'function' }, { type: 'function' })).toBe(false)
  })
  test('session lookup and removal use the same identity as settings', () => {
    let state = getDefaultAppState()
    const update: Parameters<typeof addSessionHook>[0] = apply => {
      state = apply(state)
    }
    const hook = { type: 'command', command: 'check' } as const
    const scoped = { ...hook, if: 'Read' }
    const callback = () => {}
    addSessionHook(update, 'session', 'PreToolUse', '*', hook, callback)
    addSessionHook(update, 'session', 'PreToolUse', '*', scoped)
    const lookup = (command: Parameters<typeof addSessionHook>[4]) =>
      getSessionHookCallback(state, 'session', 'PreToolUse', '*', command)
    expect(lookup({ ...hook, shell: 'bash', timeout: 15 })?.onHookSuccess).toBe(
      callback,
    )
    removeSessionHook(update, 'session', 'PreToolUse', { ...hook, timeout: 60 })
    expect(lookup(hook)).toBeUndefined()
    expect(lookup(scoped)?.hook).toEqual(scoped)
  })
})
