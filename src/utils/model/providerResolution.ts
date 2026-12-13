import { isEnvTruthy } from '../envFlags.js'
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
  readonly env: ProviderEnvironment
}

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
 * Explicit compatibility protocols take precedence over environment flags.
 * The anthropic setting leaves the cloud backend configurable. Environment
 * provider flags are checked in their historical order to preserve behavior
 * when more than one integration is configured.
 */
export function resolveApiProvider({
  modelType,
  env,
}: ProviderResolutionInput): APIProvider {
  if (
    modelType === 'openai' ||
    modelType === 'gemini' ||
    modelType === 'grok'
  ) {
    return modelType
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
 * A missing base URL selects the SDK default.
 */
export function isFirstPartyBaseUrl({
  baseUrl,
  userType,
}: FirstPartyBaseUrlInput = {}): boolean {
  if (!baseUrl) {
    return true
  }

  try {
    const host = new URL(baseUrl).host
    return (
      host === 'api.anthropic.com' ||
      (userType === 'ant' && host === 'api-staging.anthropic.com')
    )
  } catch {
    return false
  }
}
