import type { Command } from '@commander-js/extra-typings'
import { registerAgentCommands } from './agents.js'
import { registerAuthCommands } from './auth.js'
import { registerAutonomyCommands } from './autonomy.js'
import { registerBridgeCommands } from './bridge.js'
import { registerConnectionCommands } from './connections.js'
import { registerInternalCommands } from './internal.js'
import {
  registerMaintenanceCommands,
  registerSetupTokenCommand,
} from './maintenance.js'
import { registerMcpCommands } from './mcp.js'
import { registerPluginCommands } from './plugins.js'

/** Keep registration order stable for completion and unsorted help clients. */
export function registerSubcommands(
  program: Command,
  dangerouslySkipPermissions?: boolean,
): void {
  registerMcpCommands(program)
  registerConnectionCommands(program, dangerouslySkipPermissions)
  registerAuthCommands(program)
  registerPluginCommands(program)
  registerSetupTokenCommand(program)
  registerAgentCommands(program)
  registerAutonomyCommands(program)
  registerBridgeCommands(program)
  registerMaintenanceCommands(program)
  if (process.env.USER_TYPE === 'ant') registerInternalCommands(program)
}
