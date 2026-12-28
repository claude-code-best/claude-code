import { describe, test, expect } from 'bun:test'
import {
  hasCachedProfile,
  isOAuthTokenExpired,
  shouldUseClaudeAIAuth,
} from '../tokenPolicy.js'
import type { OAuthTokens } from '../types.js'

describe('token policy', () => {
  test('requires account fields and a complete stored subscription before skipping profile lookup', () => {
    const account = {
      billingType: null,
      accountCreatedAt: '2025-01-01',
      subscriptionCreatedAt: '2025-02-01',
    }
    const tokens: OAuthTokens = {
      accessToken: 'example',
      expiresAt: null,
      scopes: [],
      subscriptionType: 'pro',
      rateLimitTier: 'tier',
    }
    expect(hasCachedProfile(account, tokens)).toBe(true)
    expect(hasCachedProfile(account, null)).toBe(false)
    expect(hasCachedProfile(undefined, tokens)).toBe(false)
    expect(hasCachedProfile(account, { ...tokens, rateLimitTier: null })).toBe(
      false,
    )
    expect(
      hasCachedProfile({ ...account, billingType: undefined }, tokens),
    ).toBe(false)
  })

  test('uses the inference scope and a five minute refresh window', () => {
    expect(shouldUseClaudeAIAuth(['user:profile'])).toBe(false)
    expect(shouldUseClaudeAIAuth(['user:inference'])).toBe(true)
    expect(isOAuthTokenExpired(null)).toBe(false)
    expect(isOAuthTokenExpired(Date.now() + 240_000)).toBe(true)
    expect(isOAuthTokenExpired(Date.now() + 360_000)).toBe(false)
  })
})
