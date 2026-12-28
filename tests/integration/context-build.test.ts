import { describe, expect, test } from 'bun:test'
import {
  stripHtmlComments,
  isMemoryFilePath,
  processMemoryFile,
  getLargeMemoryFiles,
  MAX_MEMORY_CHARACTER_COUNT,
  type MemoryFileInfo,
} from '../../src/utils/claudemd.js'
import { buildEffectiveSystemPrompt } from '../../src/utils/systemPrompt.js'
import {
  createTempDir,
  cleanupTempDir,
  writeTempFile,
} from '../mocks/file-system.js'

const promptDefaults = {
  mainThreadAgentDefinition: undefined,
  customSystemPrompt: undefined,
  appendSystemPrompt: undefined,
  toolUseContext: {
    options: {
      commands: [],
      debug: false,
      mainLoopModel: 'test-model',
      tools: [],
      verbose: false,
      thinkingConfig: { type: 'disabled' },
      mcpClients: [],
      mcpResources: {},
      isNonInteractiveSession: true,
      agentDefinitions: { activeAgents: [], allAgents: [] },
    },
  },
} satisfies Omit<
  Parameters<typeof buildEffectiveSystemPrompt>[0],
  'defaultSystemPrompt'
>

// ─── CLAUDE.md Integration with System Prompt ─────────────────────────

describe('Context build: CLAUDE.md + system prompt integration', () => {
  test('buildEffectiveSystemPrompt passes through default prompt', () => {
    const result = buildEffectiveSystemPrompt({
      ...promptDefaults,
      defaultSystemPrompt: ['You are Claude.'],
    })
    expect(Array.from(result)).toEqual(['You are Claude.'])
  })

  test('buildEffectiveSystemPrompt handles empty prompts', () => {
    const result = buildEffectiveSystemPrompt({
      ...promptDefaults,
      defaultSystemPrompt: [],
    })
    expect(Array.from(result)).toEqual([])
  })

  test('buildEffectiveSystemPrompt with overrideSystemPrompt replaces everything', () => {
    const result = buildEffectiveSystemPrompt({
      ...promptDefaults,
      defaultSystemPrompt: ['Default'],
      overrideSystemPrompt: 'Override',
      customSystemPrompt: 'Custom',
      appendSystemPrompt: 'Appended',
    })
    expect(Array.from(result)).toEqual(['Override'])
  })

  test('buildEffectiveSystemPrompt with customSystemPrompt replaces default', () => {
    const result = buildEffectiveSystemPrompt({
      ...promptDefaults,
      defaultSystemPrompt: ['Default'],
      customSystemPrompt: 'Custom',
    })
    expect(Array.from(result)).toEqual(['Custom'])
  })

  test('buildEffectiveSystemPrompt with appendSystemPrompt includes both', () => {
    const result = buildEffectiveSystemPrompt({
      ...promptDefaults,
      defaultSystemPrompt: ['Main prompt'],
      appendSystemPrompt: 'Appended',
    })
    expect(Array.from(result)).toEqual(['Main prompt', 'Appended'])
    const joined = Array.from(result).join('')
    expect(joined).toContain('Main prompt')
    expect(joined).toContain('Appended')
    // Appended should come after main
    expect(joined.indexOf('Main prompt')).toBeLessThan(
      joined.indexOf('Appended'),
    )
  })
})

// ─── CLAUDE.md Discovery with Real File System ───────────────────────

describe('Context build: CLAUDE.md file system integration', () => {
  test('reads project instructions and includes once, with comments removed before prompt assembly', async () => {
    const tempDir = await createTempDir()
    try {
      const main = await writeTempFile(
        tempDir,
        'CLAUDE.md',
        '<!-- private -->Project rules\n@./style.md\n@./style.md',
      )
      await writeTempFile(tempDir, 'style.md', 'Keep examples short.')
      const files = await processMemoryFile(main, 'Project', new Set(), true)
      expect(files).toHaveLength(2)
      expect(files[1]?.parent).toBe(main)
      const result = buildEffectiveSystemPrompt({
        ...promptDefaults,
        defaultSystemPrompt: files.map(file => file.content),
      })
      expect(result[0]).toContain('Project rules')
      expect(result[0]).not.toContain('private')
      expect(result[1]).toBe('Keep examples short.')
    } finally {
      await cleanupTempDir(tempDir)
    }
  })

  test('strips HTML comments from CLAUDE.md content', () => {
    const input = '<!-- this is a comment -->Actual content'
    const { content, stripped } = stripHtmlComments(input)
    expect(content).toBe('Actual content')
    expect(stripped).toBe(true)
  })

  test('preserves code blocks when stripping HTML comments', () => {
    const input = '```\n<!-- not a real comment -->\n```\nReal text'
    const { content } = stripHtmlComments(input)
    expect(content).toContain('<!-- not a real comment -->')
    expect(content).toContain('Real text')
  })

  test('isMemoryFilePath correctly identifies CLAUDE.md paths', () => {
    expect(isMemoryFilePath('/project/CLAUDE.md')).toBe(true)
    expect(isMemoryFilePath('/project/CLAUDE.local.md')).toBe(true)
    expect(isMemoryFilePath('/project/.claude/rules/file.md')).toBe(true)
    expect(isMemoryFilePath('/project/README.md')).toBe(false)
    expect(isMemoryFilePath('/project/src/index.ts')).toBe(false)
  })
})

// ─── Large Memory File Filtering ──────────────────────────────────────

describe('Context build: large memory file filtering', () => {
  test('getLargeMemoryFiles returns empty for empty input', () => {
    expect(getLargeMemoryFiles([])).toEqual([])
  })

  test('getLargeMemoryFiles returns empty when all files are small', () => {
    const files: MemoryFileInfo[] = [
      { type: 'Project', path: '/a/CLAUDE.md', content: 'small' },
      { type: 'Project', path: '/b/CLAUDE.md', content: 'also small' },
    ]
    expect(getLargeMemoryFiles(files)).toEqual([])
  })

  test('reports only files exceeding the memory character limit', () => {
    const exact: MemoryFileInfo = {
      type: 'Project',
      path: '/a/CLAUDE.md',
      content: 'a'.repeat(MAX_MEMORY_CHARACTER_COUNT),
    }
    const over = {
      ...exact,
      path: '/b/CLAUDE.md',
      content: exact.content + 'b',
    }
    expect(getLargeMemoryFiles([exact, over])).toEqual([over])
  })
})
