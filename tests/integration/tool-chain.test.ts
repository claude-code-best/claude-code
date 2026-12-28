import { describe, expect, test } from 'bun:test'
import { z } from 'zod/v4'
import { getAllBaseTools, parseToolPreset, getTools } from '../../src/tools.js'
import {
  findToolByName,
  getEmptyToolPermissionContext,
  buildTool,
} from '../../src/Tool.js'

// ─── Tool Registration & Discovery ──────────────────────────────────────

describe('Tool chain: registration and discovery', () => {
  test('getAllBaseTools returns a non-empty array of tools', () => {
    const tools = getAllBaseTools()
    expect(tools.length).toBeGreaterThan(0)
  })

  test('all base tools have required fields', () => {
    const tools = getAllBaseTools()
    for (const tool of tools) {
      expect(tool.name).toBeTruthy()
      expect(typeof tool.description).toBe('function')
      expect(tool.inputSchema).toBeDefined()
      expect(typeof tool.call).toBe('function')
    }
  })

  test('findToolByName finds core tools from the full list', () => {
    const tools = getAllBaseTools()
    const bash = findToolByName(tools, 'Bash')
    expect(bash).toBeDefined()
    expect(bash?.name).toBe('Bash')

    const read = findToolByName(tools, 'Read')
    expect(read).toBeDefined()
    expect(read?.name).toBe('Read')

    const edit = findToolByName(tools, 'Edit')
    expect(edit).toBeDefined()
    expect(edit?.name).toBe('Edit')
  })

  test('findToolByName returns undefined for non-existent tool', () => {
    const tools = getAllBaseTools()
    expect(findToolByName(tools, 'NonExistentTool')).toBeUndefined()
  })

  test('findToolByName is case-sensitive (exact match only)', () => {
    const tools = getAllBaseTools()
    expect(findToolByName(tools, 'Bash')).toBeDefined()
    expect(findToolByName(tools, 'bash')).toBeUndefined()
  })

  test('findToolByName resolves via toolMatchesName', () => {
    const tools = getAllBaseTools()
    const agent = findToolByName(tools, 'Agent')
    expect(agent).toBeDefined()
    // Verify it can also find by checking name directly
    expect(tools.some(t => t.name === 'Agent')).toBe(true)
  })

  test('tool names are unique across the base tool list', () => {
    const tools = getAllBaseTools()
    const names = tools.map(t => t.name)
    expect(new Set(names).size).toBe(names.length)
  })
})

// ─── Tool Presets ──────────────────────────────────────────────────────

describe('Tool chain: presets', () => {
  test('parseToolPreset("default") returns "default" string', () => {
    // parseToolPreset returns a preset name string, not a tool array
    expect(parseToolPreset('default')).toBe('default')
  })

  test('parseToolPreset returns null for unknown preset', () => {
    expect(parseToolPreset('nonexistent')).toBeNull()
  })

  test('parseToolPreset is case-insensitive', () => {
    expect(parseToolPreset('DEFAULT')).toBe('default')
  })
})

// ─── getTools (with permission context) ────────────────────────────────

describe('Tool chain: getTools with context', () => {
  test('getTools returns tools (subset of base tools)', () => {
    const allTools = getAllBaseTools()
    const ctx = getEmptyToolPermissionContext()
    const tools = getTools(ctx)
    expect(tools.length).toBeGreaterThan(0)
    expect(tools.length).toBeLessThanOrEqual(allTools.length)
  })

  test('getTools results all have name and call function', () => {
    const ctx = getEmptyToolPermissionContext()
    const tools = getTools(ctx)
    for (const tool of tools) {
      expect(tool.name).toBeTruthy()
      expect(typeof tool.call).toBe('function')
    }
  })
})

// ─── buildTool + findToolByName end-to-end ─────────────────────────────

const toolMetadata = {
  maxResultSizeChars: 1_000,
  prompt: async () => 'Test prompt',
  renderToolUseMessage: () => null,
  mapToolResultToToolResultBlockParam: (data: unknown, toolUseId: string) => ({
    type: 'tool_result' as const,
    tool_use_id: toolUseId,
    content: String(data),
  }),
}

describe('Tool chain: buildTool + findToolByName', () => {
  test('a built tool can be found in a custom list', async () => {
    const customTool = buildTool({
      ...toolMetadata,
      name: 'TestTool',
      description: async () => 'A test tool',
      inputSchema: z.object({ input: z.string() }),
      call: async ({ input }: { input: string }) => ({ data: input }),
    })

    const found = findToolByName([customTool], 'TestTool')
    expect(found).toBe(customTool)
    expect(customTool.inputSchema.safeParse({}).success).toBe(false)
    const parsed = customTool.inputSchema.parse({ input: 'test' })
    const result = await customTool.call(parsed)
    expect(result.data).toBe('test')
    expect(
      customTool.mapToolResultToToolResultBlockParam(result.data, 'tool-1'),
    ).toEqual({
      type: 'tool_result',
      tool_use_id: 'tool-1',
      content: 'test',
    })
  })

  test('built tool defaults are correctly applied', () => {
    const tool = buildTool({
      ...toolMetadata,
      name: 'MinimalTool',
      description: async () => 'Minimal',
      inputSchema: z.object({}),
      call: async () => ({ data: '' }),
    })

    expect(tool.isEnabled()).toBe(true)
    expect(tool.isConcurrencySafe()).toBe(false)
    expect(tool.isReadOnly()).toBe(false)
    expect(tool.isDestructive()).toBe(false)
  })
})
