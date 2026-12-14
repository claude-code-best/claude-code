import type { Tool } from 'src/Tool.js'
import { z } from 'zod/v4'

/** Keep the internal terminal tool unavailable even if called outside the registry. */
const unavailable = 'TungstenTool is unavailable in this build'
export const TungstenTool: Tool = {
  name: 'TungstenTool',
  isEnabled: () => false,
  inputSchema: z.object({}).strict(),
  maxResultSizeChars: 0,
  isConcurrencySafe: () => false,
  isReadOnly: () => false,
  async prompt() {
    return unavailable
  },
  async description() {
    return unavailable
  },
  async call() {
    throw new Error(unavailable)
  },
  async checkPermissions() {
    return {
      behavior: 'deny',
      message: unavailable,
      decisionReason: { type: 'other', reason: unavailable },
    }
  },
  userFacingName: () => 'TungstenTool',
  toAutoClassifierInput: () => '',
  renderToolUseMessage: () => null,
  mapToolResultToToolResultBlockParam: (_, id) => ({
    type: 'tool_result',
    tool_use_id: id,
    content: unavailable,
    is_error: true,
  }),
}
export const clearSessionsWithTungstenUsage = () => {}
export const resetInitializationState = () => {}
