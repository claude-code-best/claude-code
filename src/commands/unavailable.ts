import type { Command } from '../types/command.js'

/** Internal-only commands have no backend in this distribution. */
export function unavailableCommand(): Command {
  return {
    name: 'stub',
    description: 'Unavailable in this build',
    type: 'local',
    isEnabled: () => false,
    isHidden: true,
    supportsNonInteractive: false,
    async load() {
      throw new Error('This command is unavailable in this build')
    },
  }
}
