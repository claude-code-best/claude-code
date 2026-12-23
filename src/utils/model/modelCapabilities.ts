import { readFileSync } from 'fs'
import { mkdir, writeFile } from 'fs/promises'
import isEqual from 'lodash-es/isEqual.js'
import memoize from 'lodash-es/memoize.js'
import { join } from 'path'
import { z } from 'zod/v4'
import { OAUTH_BETA_HEADER } from '../../constants/oauth.js'
import { getAnthropicClient } from '../../services/api/client.js'
import { isClaudeAISubscriber } from '../auth.js'
import { logForDebugging } from '../debug.js'
import { getClaudeConfigHomeDir } from '../envUtils.js'
import { safeParseJSON } from '../json.js'
import { lazySchema } from '../lazySchema.js'
import { isEssentialTrafficOnly } from '../privacyLevel.js'
import { jsonStringify } from '../slowOperations.js'
import {
  getAPIProvider,
  isFirstPartyAnthropicBaseUrl,
  isProxyAnthropicBaseUrl,
} from './providers.js'
import { refreshProxyModelCatalog } from './proxyModels.js'

// .strip() — don't persist internal-only fields (mycro_deployments etc.) to disk
const ModelCapabilitySchema = lazySchema(() =>
  z
    .object({
      id: z.string(),
      max_input_tokens: z.number().optional(),
      max_tokens: z.number().optional(),
    })
    .strip(),
)

const CacheFileSchema = lazySchema(() =>
  z.object({
    models: z.array(ModelCapabilitySchema()),
    timestamp: z.number(),
  }),
)

export type ModelCapability = z.infer<ReturnType<typeof ModelCapabilitySchema>>

function getCacheDir(): string {
  return join(getClaudeConfigHomeDir(), 'cache')
}

function getCachePath(): string {
  return join(getCacheDir(), 'model-capabilities.json')
}

function isModelCapabilitiesEligible(): boolean {
  // Upstream gates this to ant-only, but the /v1/models API is available
  // to all firstParty users (API key and OAuth). Enabling for everyone
  // lets model capabilities (max_input_tokens, max_tokens) be fetched
  // dynamically instead of relying on hardcoded values in context.ts.
  if (getAPIProvider() !== 'firstParty') return false
  // Proxy gateways fill the same cache file via refreshProxyModelCatalog
  // (proxyModels.ts) — reads must stay enabled for them too, otherwise
  // getContextWindowForModel can never see proxy context windows.
  if (!isFirstPartyAnthropicBaseUrl() && !isProxyAnthropicBaseUrl()) {
    return false
  }
  return true
}

// Longest-id-first so substring match prefers most specific; secondary key for stable isEqual
function sortForMatching(models: ModelCapability[]): ModelCapability[] {
  return [...models].sort(
    (a, b) => b.id.length - a.id.length || a.id.localeCompare(b.id),
  )
}

// Keyed on cache path so tests that set CLAUDE_CONFIG_DIR get a fresh read
const loadCache = memoize(
  (path: string): ModelCapability[] | null => {
    try {
      // eslint-disable-next-line custom-rules/no-sync-fs -- memoized; called from sync getContextWindowForModel
      const raw = readFileSync(path, 'utf-8')
      const parsed = CacheFileSchema().safeParse(safeParseJSON(raw, false))
      return parsed.success ? parsed.data.models : null
    } catch {
      return null
    }
  },
  path => path,
)

export function getModelCapability(model: string): ModelCapability | undefined {
  if (!isModelCapabilitiesEligible()) return undefined
  const cached = loadCache(getCachePath())
  if (!cached || cached.length === 0) return undefined
  const m = model.toLowerCase()
  const exact = cached.find(c => c.id.toLowerCase() === m)
  if (exact) return exact
  return cached.find(c => m.includes(c.id.toLowerCase()))
}

/**
 * Drop the memoized in-memory cache so the next getModelCapability read
 * sees a freshly written cache file. Callers that write the file out-of-band
 * (proxy catalog refresh) must invalidate or reads stay pinned to the
 * startup value for the whole process.
 */
export function invalidateModelCapabilitiesCache(): void {
  loadCache.cache.delete(getCachePath())
}

export async function refreshModelCapabilities(): Promise<void> {
  if (!isModelCapabilitiesEligible()) return
  if (isEssentialTrafficOnly()) return

  // Proxy gateways fill this same cache from their /v1/models catalog
  // (slug + context_window entries) instead of Anthropic's model list.
  if (isProxyAnthropicBaseUrl()) {
    const proxyModels = await refreshProxyModelCatalog(true)
    if (proxyModels.length === 0) return
    const capabilities: ModelCapability[] = proxyModels.map(m => ({
      id: m.id,
      max_input_tokens: m.max_input_tokens,
    }))
    await persistCapabilities(capabilities)
    return
  }

  try {
    const anthropic = await getAnthropicClient({ maxRetries: 1 })
    const betas = isClaudeAISubscriber() ? [OAUTH_BETA_HEADER] : undefined
    const parsed: ModelCapability[] = []
    for await (const entry of anthropic.models.list({ betas })) {
      const result = ModelCapabilitySchema().safeParse(entry)
      if (result.success) parsed.push(result.data)
    }
    if (parsed.length === 0) return

    await persistCapabilities(parsed)
  } catch (error) {
    logForDebugging(
      `[modelCapabilities] fetch failed: ${error instanceof Error ? error.message : 'unknown'}`,
    )
  }
}

/**
 * Write the capabilities cache file (id-keyed, longest-id-first) and
 * invalidate the in-memory memo so sync readers see it immediately.
 */
async function persistCapabilities(models: ModelCapability[]): Promise<void> {
  const path = getCachePath()
  const sorted = sortForMatching(models)
  if (isEqual(loadCache(path), sorted)) {
    logForDebugging('[modelCapabilities] cache unchanged, skipping write')
    return
  }

  await mkdir(getCacheDir(), { recursive: true })
  await writeFile(
    path,
    jsonStringify({ models: sorted, timestamp: Date.now() }),
    {
      encoding: 'utf-8',
      mode: 0o600,
    },
  )
  invalidateModelCapabilitiesCache()
  logForDebugging(`[modelCapabilities] cached ${sorted.length} models`)
}
