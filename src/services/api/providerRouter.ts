import type { APIProvider } from '../../utils/model/providerClassification.js'
import type { ProviderQuery, ProviderStream } from './queryTypes.js'

type ProviderAdapter = (query: ProviderQuery) => ProviderStream

// Each protocol adapter loads only when selected. Native SDK transports
// continue through Claude's cache, beta headers and retry pipeline.
const adapters = {
  openai: async function* ({ messages, systemPrompt, tools, signal, options }) {
    const { queryModelOpenAI } = await import('./openai/index.js')
    // OpenAI discovers deferred MCP tools on demand and needs the full pool.
    yield* queryModelOpenAI(messages, systemPrompt, tools, signal, options)
  },
  gemini: async function* ({
    messages,
    systemPrompt,
    filteredTools,
    signal,
    options,
    thinkingConfig,
  }) {
    const { queryModelGemini } = await import('./gemini/index.js')
    yield* queryModelGemini(
      messages,
      systemPrompt,
      filteredTools,
      signal,
      options,
      thinkingConfig,
    )
  },
  grok: async function* ({
    messages,
    systemPrompt,
    filteredTools,
    signal,
    options,
  }) {
    const { queryModelGrok } = await import('./grok/index.js')
    yield* queryModelGrok(
      messages,
      systemPrompt,
      filteredTools,
      signal,
      options,
    )
  },
  firstParty: undefined,
  vertex: undefined,
  bedrock: undefined,
  foundry: undefined,
} satisfies Record<APIProvider, ProviderAdapter | undefined>

export function getProviderAdapter(
  provider: APIProvider,
): ProviderAdapter | undefined {
  return adapters[provider]
}
