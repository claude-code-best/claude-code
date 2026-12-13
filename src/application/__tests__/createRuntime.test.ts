import { describe, expect, test } from 'bun:test'
import { createRuntime } from 'src/application/runtime/createRuntime.js'

describe('createRuntime', () => {
  test('provides isolated runtime ports', () => {
    const runtime = createRuntime()

    expect(runtime.clock.now()).toBeInstanceOf(Date)
    expect(runtime.clock.nowMilliseconds()).toBeGreaterThan(0)
    expect(runtime.ids.next()).toMatch(/[0-9a-f-]{36}/)
  })
})
