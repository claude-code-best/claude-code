import { describe, expect, test } from 'bun:test'
import { type ResumeOperations, resumeConversation } from '../resume.js'

function bindings() {
  const events: string[] = []
  const record = (name: string) => () => {
    events.push(name)
  }
  let stored = 8
  let visible: string[] = []
  const operations: ResumeOperations<string, number> = {
    readTranscript: () => ['initial'],
    async alignMode(messages) {
      messages.push('warning')
    },
    async endSession() {
      events.push('end')
    },
    async startSession() {
      events.push('start')
      return ['hook']
    },
    copyPlan: record('plan'),
    restoreContext(messages) {
      events.push('context ' + messages.length)
    },
    readTargetCosts: () => stored,
    saveCurrentCosts() {
      stored = 25
      events.push('save')
    },
    resetCosts: record('reset'),
    async switchSession() {
      events.push('switch')
    },
    restoreMetadata: record('metadata'),
    retainWorktree: record('retain'),
    adoptWorktree: record('adopt'),
    saveMode: record('mode'),
    restoreCosts(cost) {
      events.push('restore ' + cost)
    },
    restoreReplacements: record('replacements'),
    display(messages) {
      visible = messages
      events.push('display')
    },
  }
  return { events, operations, getVisible: () => visible }
}

describe('resumeConversation', () => {
  test('reads costs before overwriting config and restores indexes under the new session', async () => {
    const { operations, events, getVisible } = bindings()
    await resumeConversation('resume', operations)
    expect(events).toEqual([
      'end',
      'start',
      'plan',
      'context 3',
      'save',
      'reset',
      'switch',
      'metadata',
      'adopt',
      'mode',
      'restore 8',
      'replacements',
      'display',
    ])
    expect(getVisible()).toEqual(['initial', 'warning', 'hook'])
  })
  test('fork retains its current worktree and replacement index', async () => {
    const { operations, events } = bindings()
    operations.readTargetCosts = () => undefined
    await resumeConversation('fork', operations)
    expect(events).toEqual([
      'end',
      'start',
      'plan',
      'context 3',
      'save',
      'reset',
      'switch',
      'metadata',
      'retain',
      'mode',
      'display',
    ])
  })
  test('a failing hook prevents switching sessions and replacing the visible conversation', async () => {
    const { operations, events, getVisible } = bindings()
    operations.startSession = async () => {
      throw new Error('hook failed')
    }
    await expect(resumeConversation('resume', operations)).rejects.toThrow(
      'hook failed',
    )
    expect(events).toEqual(['end'])
    expect(getVisible()).toEqual([])
  })
})
