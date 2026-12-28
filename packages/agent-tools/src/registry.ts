export type ToolIdentity = {
  readonly name: string
  readonly aliases?: readonly string[]
}

/**
 * Checks if a tool matches the given name (primary name or alias).
 */
export function toolMatchesName(tool: ToolIdentity, name: string): boolean {
  return tool.name === name || (tool.aliases?.includes(name) ?? false)
}

/**
 * Finds a tool by name or alias from a list of tools.
 */
export function findToolByName<T extends ToolIdentity>(
  tools: readonly T[],
  name: string,
): T | undefined {
  return tools.find(t => toolMatchesName(t, name))
}
