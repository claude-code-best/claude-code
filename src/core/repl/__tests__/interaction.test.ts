import { describe, expect, test } from 'bun:test'
import {
  type Dialog,
  canRestoreInterruptedPrompt,
  cancelTarget,
  resolveFocus,
} from '../interaction.js'

const order = [
  'message-selector',
  'sandbox-permission',
  'tool-permission',
  'prompt',
  'worker-sandbox-permission',
  'elicitation',
  'cost',
  'idle-return',
  'ultraplan-choice',
  'ultraplan-launch',
  'ide-onboarding',
  'model-switch',
  'undercover-callout',
  'effort-callout',
  'remote-callout',
  'lsp-recommendation',
  'plugin-hint',
  'search-extra-tools-hint',
  'desktop-upsell',
] as const satisfies readonly Dialog[]

function focus(
  active: readonly Dialog[],
  options: Partial<{
    exiting: boolean
    typing: boolean
    blockingPanel: boolean
  }> = {},
) {
  const pending = Object.fromEntries(
    order.map(key => [key, active.includes(key)]),
  ) as Record<Dialog, boolean>
  return resolveFocus({
    exiting: false,
    typing: false,
    blockingPanel: false,
    pending,
    ...options,
  })
}

describe('resolveFocus', () => {
  test('prioritizes blocking requests before optional callouts, in stable order', () => {
    for (let index = 0; index < order.length; index++) {
      expect(focus(order.slice(index)).focusedInputDialog).toBe(order[index])
    }
    expect(focus([]).focusedInputDialog).toBeUndefined()
    expect(focus(order, { exiting: true }).focusedInputDialog).toBeUndefined()
  })
  test('typing defers requests, keeps their indicator, and permits message selection', () => {
    expect(focus(['tool-permission'], { typing: true })).toEqual({
      focusedInputDialog: undefined,
      hasSuppressedDialogs: true,
    })
    expect(focus(['idle-return'], { typing: true }).hasSuppressedDialogs).toBe(
      false,
    )
    expect(focus(order, { typing: true }).focusedInputDialog).toBe(
      'message-selector',
    )
  })
  test('sandbox approval remains reachable over a blocking panel', () => {
    expect(
      focus(['tool-permission'], { blockingPanel: true }).focusedInputDialog,
    ).toBeUndefined()
    expect(
      focus(['sandbox-permission', 'tool-permission'], { blockingPanel: true })
        .focusedInputDialog,
    ).toBe('sandbox-permission')
  })
})

describe('cancelTarget', () => {
  test('elicitation owns Escape even if another panel just closed', () => {
    expect(cancelTarget('elicitation', 100, 102, true)).toBe(
      'handled-by-dialog',
    )
  })
  test('does not interrupt a workflow on the panel dismissal keypress', () => {
    expect(cancelTarget(undefined, 100, 599, false)).toBe('consume-escape')
    expect(cancelTarget(undefined, 100, 600, false)).toBe('local')
    expect(cancelTarget(undefined, 0, 25, true)).toBe('remote')
  })
  test('interrupted confirmations and prompts take priority over remote cancellation', () => {
    expect(cancelTarget('tool-permission', 0, 1000, true)).toBe(
      'tool-permission',
    )
    expect(cancelTarget('prompt', 0, 1000, true)).toBe('prompt')
  })
})

describe('canRestoreInterruptedPrompt', () => {
  test('never overwrites newer input or rewinds a background task', () => {
    const state = {
      reason: 'user-cancel',
      queryActive: false,
      input: '',
      queued: 0,
      viewingAgent: false,
    }
    expect(canRestoreInterruptedPrompt(state)).toBe(true)
    for (const change of [
      { reason: 'background' },
      { reason: 'interrupt' },
      { reason: new Error() },
      { queryActive: true },
      { input: ' ' },
      { queued: 1 },
      { viewingAgent: true },
    ])
      expect(canRestoreInterruptedPrompt({ ...state, ...change })).toBe(false)
  })
})
