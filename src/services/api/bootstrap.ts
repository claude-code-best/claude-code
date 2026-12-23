import axios from 'axios'
import isEqual from 'lodash-es/isEqual.js'
import {
  getAnthropicApiKey,
  getClaudeAIOAuthTokens,
  hasProfileScope,
} from 'src/utils/auth.js'
import { z } from 'zod'
import { getOauthConfig, OAUTH_BETA_HEADER } from '../../constants/oauth.js'
import { getGlobalConfig, saveGlobalConfig } from '../../utils/config.js'
import { logForDebugging } from '../../utils/debug.js'
import { withOAuth401Retry } from '../../utils/http.js'
import { lazySchema } from '../../utils/lazySchema.js'
import { logError } from '../../utils/log.js'
import {
  getAPIProvider,
  isFirstPartyAnthropicBaseUrl,
} from '../../utils/model/providers.js'
import { refreshProxyModelCatalog } from '../../utils/model/proxyModels.js'
import type { ModelOption } from '../../utils/model/modelOptions.js'
import { getSettingsForSource } from '../../utils/settings/settings.js'
import { isEssentialTrafficOnly } from '../../utils/privacyLevel.js'
import { getClaudeCodeUserAgent } from '../../utils/userAgent.js'

const bootstrapResponseSchema = lazySchema(() =>
  z.object({
    client_data: z.record(z.string(), z.unknown()).nullish(),
    additional_model_options: z
      .array(
        z
          .object({
            model: z.string(),
            name: z.string(),
            description: z.string(),
          })
          .transform(({ model, name, description }) => ({
            value: model,
            label: name,
            description,
          })),
      )
      .nullish(),
  }),
)

type BootstrapResponse = z.infer<ReturnType<typeof bootstrapResponseSchema>>

/**
 * Seed the model picker from `modelPicker.options` in the user's
 * settings.json. Used when the bootstrap API is unavailable (3P provider,
 * missing auth, or essential-traffic-only) so custom model entries still
 * reach the /model picker instead of silently never appearing.
 */
function loadSettingsModelPickerSeed(): ModelOption[] {
  try {
    const settings = getSettingsForSource('userSettings')
    const rawOptions = (
      settings as unknown as { modelPicker?: { options?: unknown[] } } | null
    )?.modelPicker?.options
    if (!Array.isArray(rawOptions)) return []
    const seed: ModelOption[] = []
    for (const entry of rawOptions as Array<Record<string, unknown>>) {
      const model = entry?.model
      const label = entry?.label
      if (typeof model !== 'string' || !model) continue
      seed.push({
        value: model as ModelOption['value'],
        label: typeof label === 'string' && label ? label : model,
        description:
          typeof entry?.description === 'string' ? entry.description : model,
      })
    }
    return seed
  } catch {
    return []
  }
}

/**
 * Write user-provided model picker options into the global config cache when
 * the API returned nothing. Merges with any existing cache so manually managed
 * entries are preserved.
 */
function seedAdditionalModelOptionsFromSettings(): void {
  const seed = loadSettingsModelPickerSeed()
  if (seed.length === 0) return

  const config = getGlobalConfig()
  const existing: ModelOption[] = config.additionalModelOptionsCache ?? []
  const merged: ModelOption[] = []
  const seen = new Set<unknown>()
  for (const opt of [...existing, ...seed]) {
    if (seen.has(opt.value)) continue
    seen.add(opt.value)
    merged.push(opt)
  }
  if (isEqual(existing, merged)) return

  logForDebugging(
    `[Bootstrap] Seeded ${seed.length} model picker option(s) from settings.json`,
  )
  saveGlobalConfig(current => ({
    ...current,
    additionalModelOptionsCache: merged,
  }))
}

async function fetchBootstrapAPI(): Promise<BootstrapResponse | null> {
  if (isEssentialTrafficOnly()) {
    logForDebugging('[Bootstrap] Skipped: Nonessential traffic disabled')
    return null
  }

  if (getAPIProvider() !== 'firstParty') {
    logForDebugging('[Bootstrap] Skipped: 3P provider')
    return null
  }

  // OAuth preferred (requires user:profile scope — service-key OAuth tokens
  // lack it and would 403). Fall back to API key auth for console users.
  const apiKey = getAnthropicApiKey()
  const hasUsableOAuth =
    getClaudeAIOAuthTokens()?.accessToken && hasProfileScope()
  if (!hasUsableOAuth && !apiKey) {
    logForDebugging('[Bootstrap] Skipped: no usable OAuth or API key')
    return null
  }

  const endpoint = `${getOauthConfig().BASE_API_URL}/api/claude_cli/bootstrap`

  // withOAuth401Retry handles the refresh-and-retry. API key users fail
  // through on 401 (no refresh mechanism — no OAuth token to pass).
  try {
    return await withOAuth401Retry(async () => {
      // Re-read OAuth each call so the retry picks up the refreshed token.
      const token = getClaudeAIOAuthTokens()?.accessToken
      let authHeaders: Record<string, string>
      if (token && hasProfileScope()) {
        authHeaders = {
          Authorization: `Bearer ${token}`,
          'anthropic-beta': OAUTH_BETA_HEADER,
        }
      } else if (apiKey) {
        authHeaders = { 'x-api-key': apiKey }
      } else {
        logForDebugging('[Bootstrap] No auth available on retry, aborting')
        return null
      }

      logForDebugging('[Bootstrap] Fetching')
      const response = await axios.get<unknown>(endpoint, {
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': getClaudeCodeUserAgent(),
          ...authHeaders,
        },
        timeout: 5000,
      })
      const parsed = bootstrapResponseSchema().safeParse(response.data)
      if (!parsed.success) {
        logForDebugging(
          `[Bootstrap] Response failed validation: ${parsed.error.message}`,
        )
        return null
      }
      logForDebugging('[Bootstrap] Fetch ok')
      return parsed.data
    })
  } catch (error) {
    logForDebugging(
      `[Bootstrap] Fetch failed: ${axios.isAxiosError(error) ? (error.response?.status ?? error.code) : 'unknown'}`,
    )
    throw error
  }
}

/**
 * Merge user-provided model picker options into the API's result so
 * settings.json seeds survive a successful bootstrap fetch. Without this,
 * a successful (typically empty) additional_model_options list REPLACES
 * the cache and silently discards ccs-* entries that only exist in
 * settings.json. No-op when the API already returned everything the seed
 * has.
 */
function mergeSeedIntoAdditionalModelOptions(
  additionalModelOptions: ModelOption[],
): ModelOption[] {
  const seed = loadSettingsModelPickerSeed()
  if (seed.length === 0) return additionalModelOptions
  const merged: ModelOption[] = []
  const seen = new Set<unknown>()
  for (const opt of [...additionalModelOptions, ...seed]) {
    if (seen.has(opt.value)) continue
    seen.add(opt.value)
    merged.push(opt)
  }
  return merged
}

/**
 * Fetch bootstrap data from the API and persist to disk cache.
 */
export async function fetchBootstrapData(): Promise<void> {
  try {
    // Proxy gateways (CC Switch etc.) serve their own catalog — the
    // first-party bootstrap API (api.anthropic.com) is unreachable from
    // and irrelevant to them. Refresh the proxy catalog instead; the
    // settings.json seed below still merges so hand-picked entries
    // (ccs-*) survive alongside live slugs.
    if (
      getAPIProvider() === 'firstParty' &&
      process.env.ANTHROPIC_BASE_URL !== undefined &&
      !isFirstPartyAnthropicBaseUrl()
    ) {
      await refreshProxyModelCatalog()
      seedAdditionalModelOptionsFromSettings()
      return
    }

    const response = await fetchBootstrapAPI()
    if (!response) {
      seedAdditionalModelOptionsFromSettings()
      return
    }

    const clientData = response.client_data ?? null
    const additionalModelOptions = mergeSeedIntoAdditionalModelOptions(
      response.additional_model_options ?? [],
    )

    // Only persist if data actually changed — avoids a config write on every startup.
    const config = getGlobalConfig()
    if (
      isEqual(config.clientDataCache, clientData) &&
      isEqual(config.additionalModelOptionsCache, additionalModelOptions)
    ) {
      logForDebugging('[Bootstrap] Cache unchanged, skipping write')
      return
    }

    logForDebugging('[Bootstrap] Cache updated, persisting to disk')
    saveGlobalConfig(current => ({
      ...current,
      clientDataCache: clientData,
      additionalModelOptionsCache: additionalModelOptions,
    }))
  } catch (error) {
    logError(error)
    // A failed fetch must not strand the picker on a stale/empty cache —
    // the settings.json seed is the fallback that keeps user-defined ccs-*
    // entries visible even when api.anthropic.com is unreachable.
    seedAdditionalModelOptionsFromSettings()
  }
}
