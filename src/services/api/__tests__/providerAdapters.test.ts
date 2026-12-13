import { describe, expect, test } from 'bun:test'
import type { Tool } from '../../../Tool.js'
import { ProviderContent } from '../providerContent.js'
import { getProviderAdapter } from '../providerRouter.js'
import { buildProviderTools } from '../providerTools.js'
import {
  createCacheEditsBlock,
  createCachedMCState,
} from '../../compact/cachedMicrocompact.js'
import {
  createEditDeduplicator,
  toCacheDirectives,
  toCompactionEdits,
  toPinnedDirectives,
} from '../cacheEdits.js'

describe('protocol adapters', () => {
  test('routes only the three compatibility protocols to lazy adapters', () => {
    for (const native of [
      'firstParty',
      'vertex',
      'bedrock',
      'foundry',
    ] as const) {
      expect(getProviderAdapter(native)).toBeUndefined()
    }
    for (const provider of ['openai', 'gemini', 'grok'] as const) {
      expect(typeof getProviderAdapter(provider)).toBe('function')
    }
  })

  test('uses full tool context, preserves input order and excludes server schemas', async () => {
    const selected = [{ name: 'read' }, { name: 'computer' }] as Tool[]
    const tools = [...selected, { name: 'deferred' } as Tool]
    const { toolSchemas, standardTools } = await buildProviderTools(
      { tools, selected, deferred: new Set(['read']) },
      {
        model: 'test',
        agents: [],
        getToolPermissionContext: async () => {
          throw new Error('unexpected auth lookup')
        },
      },
      async (tool, options) => {
        expect(options.tools).toBe(tools)
        expect(options.deferLoading).toBe(tool.name === 'read')
        if (tool.name === 'computer') {
          return {
            type: 'computer_20250124',
            name: 'computer',
            display_width_px: 800,
            display_height_px: 600,
          }
        }
        return { name: tool.name, input_schema: { type: 'object' } }
      },
    )
    expect(toolSchemas).toHaveLength(2)
    expect(standardTools).toEqual([
      { name: 'read', input_schema: { type: 'object' } },
    ])
  })
})

describe('content assembly', () => {
  test('preserves numeric order, partial JSON, original events and request isolation', () => {
    const content = new ProviderContent()
    const tool = { type: 'tool_use', id: 'i', name: 'read', input: {} } as const
    content.accept({
      type: 'content_block_start',
      index: 10,
      content_block: tool,
    })
    content.accept({
      type: 'content_block_start',
      index: 2,
      content_block: { type: 'text', text: '', citations: null },
    })
    for (const partial_json of ['{"file":', '"README.md"}']) {
      content.accept({
        type: 'content_block_delta',
        index: 10,
        delta: { type: 'input_json_delta', partial_json },
      })
      content.accept({
        type: 'content_block_delta',
        index: 2,
        delta: { type: 'text_delta', text: 'a' },
      })
    }
    expect(tool.input).toEqual({})
    expect(content.ordered()).toEqual([
      { type: 'text', text: 'aa', citations: null },
      { ...tool, input: '{"file":"README.md"}' },
    ])
    expect(new ProviderContent().get(10)).toBeUndefined()
  })
  test('keeps thought signatures on the fields expected by each converter', () => {
    const content = new ProviderContent('_geminiThoughtSignature')
    content.accept({
      type: 'content_block_start',
      index: 0,
      content_block: { type: 'thinking', thinking: '', signature: '' },
    })
    content.accept({
      type: 'content_block_delta',
      index: 0,
      delta: { type: 'thinking_delta', thinking: 'trace' },
    })
    content.accept({
      type: 'content_block_start',
      index: 1,
      content_block: { type: 'text', text: '', citations: null },
    })
    for (const index of [0, 1, 2]) {
      content.accept({
        type: 'content_block_delta',
        index,
        delta: { type: 'signature_delta', signature: 'sig' },
      })
    }
    expect(content.get(0)).toEqual({
      type: 'thinking',
      thinking: 'trace',
      signature: 'sig',
    })
    expect(content.get(1)).toMatchObject({
      type: 'text',
      text: '',
      citations: null,
      _geminiThoughtSignature: 'sig',
    })
    expect(content.get(2)).toBeUndefined()
  })
})

describe('compaction cache directives', () => {
  test('translates IDs in each direction and deduplicates across previously pinned edits', () => {
    const state = createCachedMCState()
    const pinned = createCacheEditsBlock(state, ['a', 'b'])
    const next = createCacheEditsBlock(state, ['b', 'c', 'd', 'c'])
    if (!pinned || !next) throw new Error('missing compaction block')
    const unique = createEditDeduplicator()
    const prior = toPinnedDirectives({ userMessageIndex: 2, block: pinned })
    expect(prior.userMessageIndex).toBe(2)
    expect(toCompactionEdits(unique(prior.block))).toEqual(pinned)
    expect(unique(toCacheDirectives(next)).edits).toEqual([
      { type: 'delete', cache_reference: 'c' },
      { type: 'delete', cache_reference: 'd' },
    ])
    expect(unique(toCacheDirectives(next)).edits).toEqual([])
    expect(next.edits).toHaveLength(4)
    expect(createEditDeduplicator()(prior.block)).toEqual(prior.block)
  })
})
