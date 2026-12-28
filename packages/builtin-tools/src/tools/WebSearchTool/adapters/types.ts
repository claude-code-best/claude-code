import type { WebSearchProgress } from 'src/types/tools.js'

export interface SearchResult {
  title: string
  url: string
  snippet?: string
}

export interface SearchOptions {
  allowedDomains?: string[]
  blockedDomains?: string[]
  signal?: AbortSignal
  onProgress?: (progress: SearchProgress) => void
  /** Number of search results to return (default: 8) */
  numResults?: number
  /** Live crawl mode (default: 'fallback') */
  livecrawl?: 'fallback' | 'preferred'
  /** Search type (default: 'auto') */
  searchType?: 'auto' | 'fast' | 'deep'
  /** Maximum characters for context string (default: 10000) */
  contextMaxCharacters?: number
}

export type SearchProgress = WebSearchProgress

export interface WebSearchAdapter {
  search(query: string, options: SearchOptions): Promise<SearchResult[]>
}
