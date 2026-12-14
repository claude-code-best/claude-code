import type { Tools } from '../../Tool.js'
import type { toolToAPISchema } from '../../utils/api.js'
import type { Options } from './queryTypes.js'

// The SDK does not yet declare every server-side tool sent by the CLI.
const nativeOnly = new Set<string>(['advisor_20260301', 'computer_20250124'])

type SchemaContext = Pick<
  Options,
  'getToolPermissionContext' | 'agents' | 'allowedAgentTypes' | 'model'
>

interface ToolSelection {
  readonly tools: Tools
  readonly selected?: Tools
  readonly deferred?: ReadonlySet<string>
}

/** Keep the complete list for tracing and the portable subset for conversion. */
export async function buildProviderTools(
  { tools, selected = tools, deferred }: ToolSelection,
  { getToolPermissionContext, agents, allowedAgentTypes, model }: SchemaContext,
  toSchema: typeof toolToAPISchema,
) {
  const toolSchemas = await Promise.all(
    selected.map(tool =>
      toSchema(tool, {
        getToolPermissionContext,
        tools,
        agents,
        allowedAgentTypes,
        model,
        ...(deferred && { deferLoading: deferred.has(tool.name) }),
      }),
    ),
  )
  const standardTools = toolSchemas.filter(
    tool => !tool.type || !nativeOnly.has(tool.type),
  )
  return { toolSchemas, standardTools }
}
