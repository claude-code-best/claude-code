import { describe, test, expect } from 'bun:test'
import { createBetaHeaderCache } from '../betaHeaderCache.js'
import {
  getMockBillingAccessOverride,
  setMockBillingAccessOverride,
} from '../../services/mockBillingAccess.js'
import { clearMockHeaders } from '../../services/mockRateLimits.js'

describe('credential-dependent state', () => {
  test('invalidating model headers clears every derived cache', () => {
    const cache = createBetaHeaderCache()
    let epoch = 0
    const all = cache.memoizeBetas(model => [model, String(epoch)])
    const derived = cache.memoizeBetas(model => all(model).slice(1))
    expect(derived('one')).toEqual(['0'])
    epoch++
    expect(derived('one')).toEqual(['0'])
    expect(derived('two')).toEqual(['1'])
    cache.clearBetasCaches()
    expect(derived('one')).toEqual(['1'])
  })

  test('clearing mock limits removes a false billing override', () => {
    const previous = getMockBillingAccessOverride()
    try {
      setMockBillingAccessOverride(false)
      expect(getMockBillingAccessOverride()).toBe(false)
      clearMockHeaders()
      expect(getMockBillingAccessOverride()).toBeNull()
    } finally {
      setMockBillingAccessOverride(previous)
    }
  })
})
