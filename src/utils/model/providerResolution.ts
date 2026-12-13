import { isEnvTruthy } from '../envUtils.js'
import type { SettingsJson } from '../settings/types.js'
import type { APIProvider } from './providerClassification.js'

/**
 * Environment values used to choose an API provider.
 *
 * Keeping this input explicit makes provider selection deterministic and keeps
 * callers that need to inspect configuration out of the provider adapters.
 */
export type ProviderEnvironment = Readonly<Record<string, string | undefined>>

export interface ProviderResolutionInput {
  readonly modelType?: SettingsJson['modelType']
  readonly env?: ProviderEnvironment
}

const MODEL_TYPE_PROVIDERS = {
  openai: 'openai',
  gemini: 'gemini',
  grok: 'grok',
} as const satisfies Record<string, APIProvider>

const ENVIRONMENT_PROVIDERS = [
  ['CLAUDE_CODE_USE_BEDROCK', 'bedrock'],
  ['CLAUDE_CODE_USE_VERTEX', 'vertex'],
  ['CLAUDE_CODE_USE_FOUNDRY', 'foundry'],
  ['CLAUDE_CODE_USE_OPENAI', 'openai'],
  ['CLAUDE_CODE_USE_GEMINI', 'gemini'],
  ['CLAUDE_CODE_USE_GROK', 'grok'],
] as const satisfies ReadonlyArray<readonly [string, APIProvider]>

/**
 * Resolve the active provider using the documented precedence rules.
 *
 * Explicit settings take precedence over environment variables. Environment
 * provider flags are checked in their historical order to preserve behavior
 * when more than one integration is configured.
 */
export function resolveApiProvider({
  modelType,
  env = process.env,
}: ProviderResolutionInput = {}): APIProvider {
  if (modelType && modelType in MODEL_TYPE_PROVIDERS) {
    return MODEL_TYPE_PROVIDERS[modelType as keyof typeof MODEL_TYPE_PROVIDERS]
  }

  for (const [key, provider] of ENVIRONMENT_PROVIDERS) {
    if (isEnvTruthy(env[key])) {
      return provider
    }
  }

  return 'firstParty'
}

export interface FirstPartyBaseUrlInput {
  readonly baseUrl?: string
  readonly userType?: string
}

/**
 * Check whether a base URL targets Anthropic's first-party API.
 *
 * This function is pure when both arguments are provided, which lets callers
 * validate configuration without mutating process-global environment state.
 */
export function isFirstPartyBaseUrl({
  baseUrl,
  userType,
}: FirstPartyBaseUrlInput = {}): boolean {
  const resolvedBaseUrl = baseUrl ?? process.env.ANTHROPIC_BASE_URL
  if (!resolvedBaseUrl) {
    return true
  }

  try {
    const host = new URL(resolvedBaseUrl).host
    const allowedHosts = ['api.anthropic.com']
    if ((userType ?? process.env.USER_TYPE) === 'ant') {
      allowedHosts.push('api-staging.anthropic.com')
    }
    return allowedHosts.includes(host)
  } catch {
    return false
  }
}
