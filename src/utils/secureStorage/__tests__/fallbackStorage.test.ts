import { describe, expect, test } from 'bun:test'
import { createFallbackStorage } from '../fallbackStorage.js'
import type { SecureStorage, SecureStorageData } from '../types.js'

function memoryStore(
  initial: SecureStorageData | null,
  writable = true,
): SecureStorage {
  let current = initial
  return {
    name: 'memory',
    read: () => current,
    readAsync: async () => current,
    update(data) {
      if (!writable) return { success: false }
      current = data
      return { success: true }
    },
    delete() {
      current = null
      return true
    },
  }
}

describe('fallback storage migration', () => {
  const data = {
    pluginSecrets: { demo: { key: 'example' } },
  } satisfies SecureStorageData

  test('migrates a secondary record after a successful primary write', async () => {
    const primary = memoryStore(null)
    const secondary = memoryStore(data)
    const store = createFallbackStorage(primary, secondary)
    expect(store.read()).toBe(data)
    expect(await store.readAsync()).toBe(data)
    expect(store.update(data).success).toBe(true)
    expect(primary.read()).toBe(data)
    expect(secondary.read()).toBeNull()
  })

  test('removes a stale primary only when the fallback write succeeds', async () => {
    const stale = { pluginSecrets: {} }
    const primary = memoryStore(stale, false)
    const store = createFallbackStorage(primary, memoryStore(null))
    expect(store.update(data).success).toBe(true)
    expect(primary.read()).toBeNull()
    expect(await store.readAsync()).toBe(data)
    const failure = createFallbackStorage(
      memoryStore(stale, false),
      memoryStore(null, false),
    )
    expect(failure.update(data).success).toBe(false)
    expect(failure.read()).toBe(stale)
  })
})
