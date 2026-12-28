/** Only the plans recognized by the CLI are mapped to a subscription. */
export type SubscriptionType = 'max' | 'pro' | 'enterprise' | 'team'

// These identifiers are issued by the service. Unknown values must survive
// profile refreshes and cache writes without a new CLI release.
export type BillingType = string
export type RateLimitTier = string
export type ReferralCampaign = string

/** Wire format for the authorization-code and refresh grants. */
export interface OAuthTokenExchangeResponse {
  access_token: string
  refresh_token?: string
  expires_in: number
  scope?: string
  token_type?: string
  account?: { uuid: string; email_address: string }
  organization?: { uuid: string }
}

export interface OAuthProfileResponse {
  account: {
    uuid: string
    email: string
    display_name?: string | null
    created_at?: string
    has_claude_max?: boolean
    has_claude_pro?: boolean
  }
  organization: {
    uuid: string
    organization_type?: string | null
    rate_limit_tier?: RateLimitTier | null
    has_extra_usage_enabled?: boolean | null
    billing_type?: BillingType | null
    subscription_created_at?: string | null
  }
}

export interface UserRolesResponse {
  organization_role?: string | null
  workspace_role?: string | null
  organization_name?: string | null
}

/** The persistent subset deliberately excludes account and profile details. */
export interface StoredOAuthTokens {
  accessToken: string
  refreshToken?: string | null
  /** Unix time in milliseconds. Inference-only environment tokens have no expiry. */
  expiresAt: number | null
  scopes: string[]
  subscriptionType: SubscriptionType | null
  rateLimitTier: RateLimitTier | null
}

export interface OAuthTokens extends StoredOAuthTokens {
  profile?: OAuthProfileResponse
  tokenAccount?: {
    uuid: string
    emailAddress: string
    organizationUuid?: string
  }
}

export interface OAuthProfileInfo {
  subscriptionType: SubscriptionType | null
  rateLimitTier: RateLimitTier | null
  displayName?: string
  hasExtraUsageEnabled: boolean | null
  billingType: BillingType | null
  accountCreatedAt?: string
  subscriptionCreatedAt?: string
  rawProfile?: OAuthProfileResponse
}

export interface ReferrerRewardInfo {
  amount_minor_units: number
  currency: string
}

export interface ReferralEligibilityResponse {
  eligible: boolean
  remaining_passes?: number | null
  referrer_reward?: ReferrerRewardInfo | null
  referral_code_details?: {
    campaign?: ReferralCampaign
    referral_link?: string
  } | null
}

export interface ReferralRedemptionsResponse {
  limit?: number | null
  /** The UI checks whether each slot is occupied and never reads personal data. */
  redemptions?: readonly (Record<string, unknown> | null)[] | null
}
