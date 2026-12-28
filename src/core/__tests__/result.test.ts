import { describe, expect, test } from 'bun:test'
import { failure, success } from 'src/core/result.js'

describe('Result', () => {
  test('creates a success value', () => {
    expect(success(42)).toEqual({ ok: true, value: 42 })
  })

  test('creates a failure value', () => {
    expect(failure('invalid input')).toEqual({
      ok: false,
      error: 'invalid input',
    })
  })
})
