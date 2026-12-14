export type { PromptCommand, Command } from 'src/commands.js'
export type builtInCommandNames =
  typeof import('src/commands.js').builtInCommandNames
export type findCommand = typeof import('src/commands.js').findCommand
export type getCommands = typeof import('src/commands.js').getCommands
export type getCommandName = typeof import('src/commands.js').getCommandName
export type getSkillToolCommands =
  typeof import('src/commands.js').getSkillToolCommands
export type getSlashCommandToolSkills =
  typeof import('src/commands.js').getSlashCommandToolSkills
