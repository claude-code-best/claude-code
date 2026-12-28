import type { OAuthDiscoveryState } from '@modelcontextprotocol/sdk/client/auth.js'
import type { StoredOAuthTokens } from '../../services/oauth/types.js'

/** A server can have a client registration before it has an access token. */
export interface McpOAuthRegistration {
  serverName: string
  serverUrl: string
  accessToken: string
  expiresAt: number
  refreshToken?: string
  clientId?: string
  clientSecret?: string
  scope?: string
  stepUpScope?: string
  discoveryState?: OAuthDiscoveryState
}

/** Distinct lookup keys prevent collisions between issuers, servers and plugins. */
export interface SecureStorageData {
  claudeAiOauth?: StoredOAuthTokens
  trustedDeviceToken?: string
  mcpOAuth?: Record<string, McpOAuthRegistration>
  mcpOAuthClientConfig?: Record<string, { clientSecret: string }>
  mcpXaaIdp?: Record<string, { idToken: string; expiresAt: number }>
  mcpXaaIdpConfig?: Record<string, { clientSecret: string }>
  pluginSecrets?: Record<string, Record<string, string>>
}

export interface SecureStorage {
  readonly name: string
  read(): SecureStorageData | null
  readAsync(): Promise<SecureStorageData | null>
  update(data: SecureStorageData): { success: boolean; warning?: string }
  delete(): boolean
}
