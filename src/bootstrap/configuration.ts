import type { AgentColorName } from '@claude-code-best/builtin-tools/tools/AgentTool/agentColorManager.js'
import type { SettingSource } from 'src/utils/settings/constants.js'
import type { ChannelEntry } from './sessionState.js'
import type { SessionState } from './sessionState.js'
type State = Pick<
  SessionState,
  | 'additionalDirectoriesForClaudeMd'
  | 'agentColorMap'
  | 'allowedChannels'
  | 'allowedSettingSources'
  | 'apiKeyFromFd'
  | 'chromeFlagOverride'
  | 'clientType'
  | 'flagSettingsInline'
  | 'flagSettingsPath'
  | 'hasDevChannels'
  | 'inlinePlugins'
  | 'isInteractive'
  | 'isRemoteMode'
  | 'kairosActive'
  | 'mainThreadAgentType'
  | 'oauthTokenFromFd'
  | 'questionPreviewFormat'
  | 'sdkAgentProgressSummariesEnabled'
  | 'sessionBypassPermissionsMode'
  | 'sessionIngressToken'
  | 'sessionSource'
  | 'strictToolResultPairing'
  | 'useCoworkPlugins'
  | 'userMsgOptIn'
>
export function createConfigurationState(
  state: State,
  resetSettingsCache: () => void,
) {
  function getIsNonInteractiveSession(): boolean {
    return !state.isInteractive
  }

  function getIsInteractive(): boolean {
    return state.isInteractive
  }

  function setIsInteractive(value: boolean): void {
    state.isInteractive = value
  }

  function getClientType(): string {
    return state.clientType
  }

  function setClientType(type: string): void {
    state.clientType = type
  }

  function getSdkAgentProgressSummariesEnabled(): boolean {
    return state.sdkAgentProgressSummariesEnabled
  }

  function setSdkAgentProgressSummariesEnabled(value: boolean): void {
    state.sdkAgentProgressSummariesEnabled = value
  }

  function getKairosActive(): boolean {
    return state.kairosActive
  }

  function setKairosActive(value: boolean): void {
    state.kairosActive = value
  }

  function getStrictToolResultPairing(): boolean {
    return state.strictToolResultPairing
  }

  function setStrictToolResultPairing(value: boolean): void {
    state.strictToolResultPairing = value
  }

  // Field name 'userMsgOptIn' avoids excluded-string substrings ('BriefTool',
  // 'SendUserMessage' — case-insensitive). All callers are inside feature()
  // guards so these accessors don't need their own (matches getKairosActive).
  function getUserMsgOptIn(): boolean {
    return state.userMsgOptIn
  }

  function setUserMsgOptIn(value: boolean): void {
    state.userMsgOptIn = value
  }

  function setSessionSource(source: string): void {
    state.sessionSource = source
  }

  function getQuestionPreviewFormat(): 'markdown' | 'html' | undefined {
    return state.questionPreviewFormat
  }

  function setQuestionPreviewFormat(format: 'markdown' | 'html'): void {
    state.questionPreviewFormat = format
  }

  function getAgentColorMap(): Map<string, AgentColorName> {
    return state.agentColorMap
  }

  function getFlagSettingsPath(): string | undefined {
    return state.flagSettingsPath
  }

  function setFlagSettingsPath(path: string | undefined): void {
    state.flagSettingsPath = path
  }

  function getFlagSettingsInline(): Record<string, unknown> | null {
    return state.flagSettingsInline
  }

  function setFlagSettingsInline(
    settings: Record<string, unknown> | null,
  ): void {
    state.flagSettingsInline = settings
  }

  function getSessionIngressToken(): string | null | undefined {
    return state.sessionIngressToken
  }

  function setSessionIngressToken(token: string | null): void {
    state.sessionIngressToken = token
  }

  function getOauthTokenFromFd(): string | null | undefined {
    return state.oauthTokenFromFd
  }

  function setOauthTokenFromFd(token: string | null): void {
    state.oauthTokenFromFd = token
  }

  function getApiKeyFromFd(): string | null | undefined {
    return state.apiKeyFromFd
  }

  function setApiKeyFromFd(key: string | null): void {
    state.apiKeyFromFd = key
  }

  function getAllowedSettingSources(): SettingSource[] {
    return state.allowedSettingSources
  }

  function setAllowedSettingSources(sources: SettingSource[]): void {
    state.allowedSettingSources = sources
  }

  function preferThirdPartyAuthentication(): boolean {
    // IDE extension should behave as 1P for authentication reasons.
    return getIsNonInteractiveSession() && state.clientType !== 'claude-vscode'
  }

  function setInlinePlugins(plugins: Array<string>): void {
    state.inlinePlugins = plugins
  }

  function getInlinePlugins(): Array<string> {
    return state.inlinePlugins
  }

  function setChromeFlagOverride(value: boolean | undefined): void {
    state.chromeFlagOverride = value
  }

  function getChromeFlagOverride(): boolean | undefined {
    return state.chromeFlagOverride
  }

  function setUseCoworkPlugins(value: boolean): void {
    state.useCoworkPlugins = value
    resetSettingsCache()
  }

  function getUseCoworkPlugins(): boolean {
    return state.useCoworkPlugins
  }

  function setSessionBypassPermissionsMode(enabled: boolean): void {
    state.sessionBypassPermissionsMode = enabled
  }

  function getSessionBypassPermissionsMode(): boolean {
    return state.sessionBypassPermissionsMode
  }

  function getMainThreadAgentType(): string | undefined {
    return state.mainThreadAgentType
  }

  function setMainThreadAgentType(agentType: string | undefined): void {
    state.mainThreadAgentType = agentType
  }

  function getIsRemoteMode(): boolean {
    return state.isRemoteMode
  }

  function setIsRemoteMode(value: boolean): void {
    state.isRemoteMode = value
  }

  function getAdditionalDirectoriesForClaudeMd(): string[] {
    return state.additionalDirectoriesForClaudeMd
  }

  function setAdditionalDirectoriesForClaudeMd(directories: string[]): void {
    state.additionalDirectoriesForClaudeMd = directories
  }

  function getAllowedChannels(): ChannelEntry[] {
    return state.allowedChannels
  }

  function setAllowedChannels(entries: ChannelEntry[]): void {
    state.allowedChannels = entries
  }

  function getHasDevChannels(): boolean {
    return state.hasDevChannels
  }

  function setHasDevChannels(value: boolean): void {
    state.hasDevChannels = value
  }

  function isReplBridgeActive(): boolean {
    return false
  }

  return {
    getIsNonInteractiveSession,
    getIsInteractive,
    setIsInteractive,
    getClientType,
    setClientType,
    getSdkAgentProgressSummariesEnabled,
    setSdkAgentProgressSummariesEnabled,
    getKairosActive,
    setKairosActive,
    getStrictToolResultPairing,
    setStrictToolResultPairing,
    getUserMsgOptIn,
    setUserMsgOptIn,
    setSessionSource,
    getQuestionPreviewFormat,
    setQuestionPreviewFormat,
    getAgentColorMap,
    getFlagSettingsPath,
    setFlagSettingsPath,
    getFlagSettingsInline,
    setFlagSettingsInline,
    getSessionIngressToken,
    setSessionIngressToken,
    getOauthTokenFromFd,
    setOauthTokenFromFd,
    getApiKeyFromFd,
    setApiKeyFromFd,
    getAllowedSettingSources,
    setAllowedSettingSources,
    preferThirdPartyAuthentication,
    setInlinePlugins,
    getInlinePlugins,
    setChromeFlagOverride,
    getChromeFlagOverride,
    setUseCoworkPlugins,
    getUseCoworkPlugins,
    setSessionBypassPermissionsMode,
    getSessionBypassPermissionsMode,
    getMainThreadAgentType,
    setMainThreadAgentType,
    getIsRemoteMode,
    setIsRemoteMode,
    getAdditionalDirectoriesForClaudeMd,
    setAdditionalDirectoriesForClaudeMd,
    getAllowedChannels,
    setAllowedChannels,
    getHasDevChannels,
    setHasDevChannels,
    isReplBridgeActive,
  }
}
