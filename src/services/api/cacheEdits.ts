import type {
  CacheEditsBlock,
  PinnedCacheEdits,
} from '../compact/cachedMicrocompact.js'

export type CacheDirectives = {
  type: 'cache_edits'
  edits: { type: 'delete'; cache_reference: string }[]
}

export type PinnedDirectives = {
  userMessageIndex: number
  block: CacheDirectives
}

/**
 * Compaction tracks tool IDs. Requests refer to the cache_reference that
 * addCacheBreakpoints attaches to the matching tool_result. Keep the two
 * representations explicit so distinct IDs never deduplicate as undefined.
 */
export function toCacheDirectives(block: CacheEditsBlock): CacheDirectives {
  return {
    type: 'cache_edits',
    edits: block.edits.map(edit => ({
      type: 'delete',
      cache_reference: edit.tool_use_id,
    })),
  }
}

export function toPinnedDirectives({
  userMessageIndex,
  block,
}: PinnedCacheEdits): PinnedDirectives {
  return { userMessageIndex, block: toCacheDirectives(block) }
}

export function toCompactionEdits(block: CacheDirectives): CacheEditsBlock {
  return {
    type: 'cache_edits',
    edits: block.edits.map(edit => ({
      type: 'delete_tool_result',
      tool_use_id: edit.cache_reference,
    })),
  }
}

/** Build a deduplicator scoped to a single request, including pinned blocks. */
export function createEditDeduplicator() {
  const seen = new Set<string>()
  return (block: CacheDirectives): CacheDirectives => ({
    ...block,
    edits: block.edits.filter(({ cache_reference }) => {
      if (seen.has(cache_reference)) return false
      seen.add(cache_reference)
      return true
    }),
  })
}
