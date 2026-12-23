// biome-ignore-all assist/source/organizeImports: ANT-ONLY import markers must not be reordered
import axios from 'axios'
import { z } from 'zod/v4'
import { getGlobalConfig, saveGlobalConfig } from '../config.js'
import { logForDebugging } from '../debug.js'
import { getClaudeCodeUserAgent } from '../userAgent.js'
import { getAPIProvider, isFirstPartyAnthropicBaseUrl } from './providers.js'
import type { ModelOption } from './modelOptions.js'

/**
 * CC Switch / custom-gateway model catalog sync.
 *
 * When ANTHROPIC_BASE_URL points at a non-Anthropic proxy (CC Switch at
 * 127.0.0.1:15721, local gateways, etc.) the first-party bootstrap API and
 * the Anthropic model list are both unreachable / inapplicable, so the
 * /model picker can only see static entries. This module fetches the proxy's
 * live catalog and merges picker rows into the cache that getModelOptions
 * consumes (getGlobalConfig().additionalModelOptionsCache, written via
 * saveGlobalConfig), so the picker tracks the proxy's runtime pool/slug
 * switches instead of a frozen settings.json seed.
 *
 * It RETURNS the parsed capabilities (slug + context window); the caller
 * (modelCapabilities.refreshModelCapabilities) owns writing the
 * model-capabilities.json cache file, which avoids an import cycle between
 * the two modules.
 *
 * The catalog refresh is opportunistic (startup + the 404/429 error hooks
 * in services/api/errors.ts), never on the hot path, and is TTL-guarded +
 * in-flight-guarded so it is safe to fire from several sites.
 */

// Observed live from the CC Switch proxy (GET /v1/models): top-level
// {cc_switch_official_speed_tiers, models[]} where entries key on
// slug/display_name/context_window/description — NO id/max_input_tokens.
// Anthropic's own /v1/models (and compatible gateways) return {data[]} with
// id/max_input_tokens. Parse both.
const proxyModelSchema = z.union([
  z.object({
    models: z.array(
      z.object({
        slug: z.string(),
        display_name: z.string().optional(),
        description: z.string().optional(),
        context_window: z.number().optional(),
      }),
    ),
  }),
  z.object({
    data: z.array(
      z.object({
        id: z.string(),
        display_name: z.string().optional(),
        max_input_tokens: z.number().optional(),
      }),
    ),
  }),
])

type ProxyModel = { id: string; displayName?: string; contextWindow?: number }

export type ProxyModelCapability = {
  id: string
  max_input_tokens?: number
}

export function isProxyModelEndpoint(): boolean {
  return (
    getAPIProvider() === 'firstParty' &&
    Boolean(process.env.ANTHROPIC_BASE_URL) &&
    !isFirstPartyAnthropicBaseUrl()
  )
}

const PROXY_CATALOG_TTL_MS = 5 * 60 * 1000
let lastFetchAt = 0
let inFlight: Promise<ProxyModelCapability[]> | null = null

function parseCatalog(raw: unknown): ProxyModel[] {
  const parsed = proxyModelSchema.safeParse(raw)
  if (!parsed.success) {
    logForDebugging(
      `[proxyModels] catalog parse failed: ${parsed.error.message}`,
    )
    return []
  }
  return 'models' in parsed.data
    ? parsed.data.models.map(m => ({
        id: m.slug,
        displayName: m.display_name,
        contextWindow: m.context_window,
      }))
    : parsed.data.data.map(m => ({
        id: m.id,
        displayName: m.display_name,
        contextWindow: m.max_input_tokens,
      }))
}

/**
 * Fetch the proxy catalog, merge picker rows into the options cache, and
 * return the capabilities so the caller can persist the capabilities file.
 * Proxy entries win on value collisions: stale seed/cache rows with the
 * same value are replaced by the live row. Returns [] when not a proxy
 * endpoint, the fetch failed, or the catalog was empty.
 */
export async function refreshProxyModelCatalog(
  force = false,
): Promise<ProxyModelCapability[]> {
  if (!isProxyModelEndpoint()) return []
  const now = Date.now()
  if (!force && now - lastFetchAt < PROXY_CATALOG_TTL_MS) return []
  if (inFlight) return inFlight

  const token = process.env.ANTHROPIC_AUTH_TOKEN
  const base = process.env.ANTHROPIC_BASE_URL ?? ''
  const task = (async (): Promise<ProxyModelCapability[]> => {
    try {
      const response = await axios.get<unknown>(`${base}/v1/models`, {
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': getClaudeCodeUserAgent(),
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        timeout: 5000,
      })
      const models = parseCatalog(response.data)
      lastFetchAt = Date.now()
      if (models.length === 0) return []

      logForDebugging(
        `[proxyModels] catalog: ${models.length} model(s) from ${process.env.ANTHROPIC_BASE_URL}`,
      )

      const options: ModelOption[] = models.map(m => {
        const label = m.displayName ?? m.id
        return {
          value: m.id,
          label,
          description: m.contextWindow
            ? `${Math.round(m.contextWindow / 1000)}K context · ${label}`
            : label,
        }
      })

      // Merge picker options — proxy-wins dedup by value.
      const config = getGlobalConfig()
      const incoming = new Map(options.map(o => [o.value, o]))
      const merged: ModelOption[] = []
      for (const opt of config.additionalModelOptionsCache ?? []) {
        const live = incoming.get(opt.value)
        merged.push(live ?? opt)
        if (live) incoming.delete(opt.value)
      }
      for (const opt of incoming.values()) {
        merged.push(opt)
      }
      saveGlobalConfig(current => ({
        ...current,
        additionalModelOptionsCache: merged,
      }))

      return models
        .filter(m => m.contextWindow !== undefined)
        .map(m => ({
          id: m.id,
          max_input_tokens: m.contextWindow,
        }))
    } catch (error) {
      logForDebugging(
        `[proxyModels] fetch failed: ${error instanceof Error ? error.message : 'unknown'}`,
      )
      return []
    }
  })()
  inFlight = task.finally(() => {
    inFlight = null
  })
  return task
}
