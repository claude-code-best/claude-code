import type {
  OAuthProfileInfo,
  OAuthProfileResponse,
  OAuthTokenExchangeResponse,
  OAuthTokens,
  SubscriptionType,
} from './types.js'

export function parseScopes(scopeString?: string): string[] {
  return scopeString?.split(' ').filter(Boolean) ?? []
}

function subscriptionFor(
  organization: string | null | undefined,
): SubscriptionType | null {
  switch (organization) {
    case 'claude_max':
      return 'max'
    case 'claude_pro':
      return 'pro'
    case 'claude_enterprise':
      return 'enterprise'
    case 'claude_team':
      return 'team'
    default:
      return null
  }
}

export function mapProfile(profile?: OAuthProfileResponse): OAuthProfileInfo {
  const account = profile?.account
  const org = profile?.organization
  return {
    subscriptionType: subscriptionFor(org?.organization_type),
    rateLimitTier: org?.rate_limit_tier ?? null,
    hasExtraUsageEnabled: org?.has_extra_usage_enabled ?? null,
    billingType: org?.billing_type ?? null,
    ...(account?.display_name && { displayName: account.display_name }),
    ...(account?.created_at && { accountCreatedAt: account.created_at }),
    ...(org?.subscription_created_at && {
      subscriptionCreatedAt: org.subscription_created_at,
    }),
    rawProfile: profile,
  }
}

type GrantProfile = Pick<
  OAuthProfileInfo,
  'subscriptionType' | 'rateLimitTier' | 'rawProfile'
>

/** Both grants use the same wire format. A refresh may omit a replacement token. */
export function mapGrant(
  grant: OAuthTokenExchangeResponse,
  profile: GrantProfile,
  issuedAtMs: number,
  previousRefreshToken?: string,
): OAuthTokens {
  const { refresh_token = previousRefreshToken } = grant
  return {
    accessToken: grant.access_token,
    refreshToken: refresh_token,
    expiresAt: issuedAtMs + grant.expires_in * 1000,
    scopes: parseScopes(grant.scope),
    subscriptionType: profile.subscriptionType,
    rateLimitTier: profile.rateLimitTier,
    profile: profile.rawProfile,
    tokenAccount: grant.account
      ? {
          uuid: grant.account.uuid,
          emailAddress: grant.account.email_address,
          organizationUuid: grant.organization?.uuid,
        }
      : undefined,
  }
}
