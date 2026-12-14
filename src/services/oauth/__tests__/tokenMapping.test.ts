import { describe, expect, test } from 'bun:test'
import { mapGrant, mapProfile, parseScopes } from '../tokenMapping.js'
import type {
  OAuthProfileResponse,
  OAuthTokenExchangeResponse,
} from '../types.js'

const grant = {
  access_token: 'example',
  expires_in: 60,
  scope: '  user:profile   user:inference ',
  account: { uuid: 'a', email_address: 'example@example.org' },
  organization: { uuid: 'o' },
} satisfies OAuthTokenExchangeResponse

function profile(kind: string): OAuthProfileResponse {
  return {
    account: { uuid: 'a', email: 'example@example.org', display_name: 'Jane' },
    organization: {
      uuid: 'o',
      organization_type: kind,
      rate_limit_tier: 'new_tier',
      billing_type: 'new_billing',
      has_extra_usage_enabled: false,
    },
  }
}

describe('mapProfile', () => {
  test.each([
    ['claude_max', 'max'],
    ['claude_pro', 'pro'],
    ['claude_enterprise', 'enterprise'],
    ['claude_team', 'team'],
    ['other', null],
  ] as const)('maps %s to a stable subscription identifier', (kind, expected) => {
    const rawProfile = profile(kind)
    expect(mapProfile(rawProfile)).toEqual({
      subscriptionType: expected,
      displayName: 'Jane',
      billingType: 'new_billing',
      rateLimitTier: 'new_tier',
      hasExtraUsageEnabled: false,
      rawProfile,
    })
  })

  test('does not infer a plan or permission when profile retrieval failed', () => {
    expect(mapProfile()).toMatchObject({
      subscriptionType: null,
      rateLimitTier: null,
      billingType: null,
      hasExtraUsageEnabled: null,
    })
  })
})

describe('mapGrant', () => {
  test('maps account casing, scopes and seconds to milliseconds for a new login', () => {
    const raw = profile('claude_team')
    expect(mapGrant(grant, mapProfile(raw), 500)).toEqual({
      accessToken: 'example',
      refreshToken: undefined,
      expiresAt: 60500,
      scopes: ['user:profile', 'user:inference'],
      subscriptionType: 'team',
      rateLimitTier: 'new_tier',
      profile: raw,
      tokenAccount: {
        uuid: 'a',
        emailAddress: 'example@example.org',
        organizationUuid: 'o',
      },
    })
  })

  test('keeps the original refresh value only if no replacement is provided', () => {
    const existing = mapProfile()
    expect(mapGrant(grant, existing, 0, 'old').refreshToken).toBe('old')
    expect(
      mapGrant({ ...grant, refresh_token: 'new' }, existing, 0, 'old')
        .refreshToken,
    ).toBe('new')
  })

  test('does not fabricate scopes, organization or identity', () => {
    expect(parseScopes(undefined)).toEqual([])
    const tokens = mapGrant(
      { access_token: 'example', expires_in: 1 },
      mapProfile(),
      0,
    )
    expect(tokens.tokenAccount).toBeUndefined()
    expect(tokens.scopes).toEqual([])
    expect(tokens.profile).toBeUndefined()
  })
})
