import { getAnthropicApiKey } from 'src/utils/auth.js'
import { getGlobalConfig } from 'src/utils/config.js'
import { requestApiKeyProfile } from './profileTransport.js'
import type { OAuthProfileResponse } from './types.js'

export { getOauthProfileFromOauthToken } from './profileTransport.js'

export async function getOauthProfileFromApiKey(): Promise<
  OAuthProfileResponse | undefined
> {
  const accountUuid = getGlobalConfig().oauthAccount?.accountUuid
  const apiKey = getAnthropicApiKey()
  if (!accountUuid || !apiKey) return undefined
  return requestApiKeyProfile(accountUuid, apiKey)
}
