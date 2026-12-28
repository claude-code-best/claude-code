import { describe, test, expect } from 'bun:test'
import { createSessionStore } from 'src/bootstrap/sessionStore.js'
import { failure, success, type RuntimePorts } from 'src/core/index.js'
import { asSessionId } from 'src/types/ids.js'

function scope(available = true) {
  let time = 100
  let id = 0
  let resets = 0
  const runtime: RuntimePorts = {
    currentDirectory: () => '/e\u0301',
    canonicalize: () =>
      available ? success('/real') : failure(new Error('volume offline')),
    clock: { nowMilliseconds: () => time },
    ids: { next: () => String(++id) },
    internal: () => true,
  }
  return {
    store: createSessionStore(runtime, () => resets++),
    tick: () => time++,
    resets: () => resets,
  }
}
describe('session store', () => {
  test('normalizes the original path when a mounted directory is unavailable', () => {
    expect(scope(false).store.identity.getOriginalCwd()).toBe('/é')
    expect(scope().store.identity.getProjectRoot()).toBe('/real')
  })
  test('switches identities before notification and cleans up the old slug', () => {
    const {
      store: { identity },
    } = scope()
    const changes: string[] = []
    identity.setPlanSlugCacheEntry(identity.getSessionId(), 'old')
    identity.onSessionSwitch(id =>
      changes.push(id + ':' + identity.getSessionProjectDir()),
    )
    identity.switchSession(asSessionId('other'), '/other')
    expect(changes).toEqual(['other:/other'])
    expect(identity.getPlanSlugCache().size).toBe(0)
    identity.regenerateSessionId({ setCurrentAsParent: true })
    expect(identity.getParentSessionId()).toBe(asSessionId('other'))
    expect(identity.getSessionProjectDir()).toBeNull()
  })
  test('isolates turn budgets, time, hooks, settings and mutable collections', () => {
    const a = scope()
    const b = scope()
    a.store.identity.getSessionCreatedTeams().add('a')
    a.store.accounting.snapshotOutputTokensForTurn(42)
    a.store.configuration.setUseCoworkPlugins(true)
    a.tick()
    expect(a.store.accounting.getTotalDuration()).toBe(1)
    expect(b.store.accounting.getTotalDuration()).toBe(0)
    expect(b.store.accounting.getCurrentTurnTokenBudget()).toBeNull()
    expect(b.store.identity.getSessionCreatedTeams().size).toBe(0)
    expect([a.resets(), b.resets()]).toEqual([1, 0])
    a.store.reset()
    expect(a.store.accounting.getCurrentTurnTokenBudget()).toBeNull()
    expect(a.store.identity.getSessionCreatedTeams().size).toBe(0)
  })
  test('clears pending interaction timestamps and subscriptions on reset', () => {
    const { store, tick } = scope()
    let changes = 0
    store.identity.onSessionSwitch(() => changes++)
    store.interaction.updateLastInteractionTime()
    store.reset()
    tick()
    store.interaction.flushInteractionTime()
    store.identity.switchSession(asSessionId('new'))
    expect(store.interaction.getLastInteractionTime()).toBe(100)
    expect(changes).toBe(0)
  })
})
