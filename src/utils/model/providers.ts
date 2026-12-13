import type { AnalyticsMetadata_I_VERIFIED_THIS_IS_NOT_CODE_OR_FILEPATHS } from '../../services/analytics/index.js'
import { getInitialSettings } from '../settings/settings.js'
import type { SettingsJson } from '../settings/types.js'
import type { APIProvider } from './providerClassification.js'
import {
  isFirstPartyBaseUrl,
  resolveApiProvider,
  type FirstPartyBaseUrlInput,
  type ProviderEnvironment,
  type ProviderResolutionInput,
} from './providerResolution.js'

export {
  type APIProvider,
  isThirdPartyAPIProvider,
} from './providerClassification.js'
export {
  isFirstPartyBaseUrl,
  resolveApiProvider,
  type FirstPartyBaseUrlInput,
  type ProviderEnvironment,
  type ProviderResolutionInput,
} from './providerResolution.js'

/**
 * Resolve the active provider from persisted settings and process environment.
 *
 * This compatibility wrapper remains the application-facing API while the
 * pure resolver in providerResolution.ts is used by tests and infrastructure.
 */
export function getAPIProvider(
  settings: Pick<SettingsJson, 'modelType'> = getInitialSettings(),
): APIProvider {
  return resolveApiProvider({
    modelType: settings.modelType,
    env: process.env,
  })
}

export function getAPIProviderForStatsig(): AnalyticsMetadata_I_VERIFIED_THIS_IS_NOT_CODE_OR_FILEPATHS {
  return getAPIProvider() as AnalyticsMetadata_I_VERIFIED_THIS_IS_NOT_CODE_OR_FILEPATHS
}

/**
 * Check if ANTHROPIC_BASE_URL is a first-party Anthropic API URL.
 * Returns true if not set (default API) or points to api.anthropic.com
 * (or api-staging.anthropic.com for ant users).
 */
export function isFirstPartyAnthropicBaseUrl(
  input: FirstPartyBaseUrlInput = {},
): boolean {
  return isFirstPartyBaseUrl(input)
}
