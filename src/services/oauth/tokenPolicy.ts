import { CLAUDE_AI_INFERENCE_SCOPE } from '../../constants/oauth.js'
import type { OAuthTokens } from './types.js'

/**
 * Check if the user has Claude.ai authentication scope
 * @private Only call this if you're OAuth / auth related code!
 */
export function shouldUseClaudeAIAuth(scopes: string[] | undefined): boolean {
  return Boolean(scopes?.includes(CLAUDE_AI_INFERENCE_SCOPE))
}

export function isOAuthTokenExpired(expiresAt: number | null): boolean {
  if (expiresAt === null) {
    return false
  }

  const bufferTime = 5 * 60 * 1000
  const now = Date.now()
  const expiresWithBuffer = now + bufferTime
  return expiresWithBuffer >= expiresAt
}

// Secure storage may have been wiped independently of the account profile.
// Skip the profile request only when both stores contain all required fields.
export function hasCachedProfile(
  account:
    | {
        billingType?: string | null
        accountCreatedAt?: string
        subscriptionCreatedAt?: string
      }
    | undefined,
  existing: OAuthTokens | null,
): boolean {
  return (
    account?.billingType !== undefined &&
    account.accountCreatedAt !== undefined &&
    account.subscriptionCreatedAt !== undefined &&
    existing?.subscriptionType != null &&
    existing.rateLimitTier != null
  )
}
