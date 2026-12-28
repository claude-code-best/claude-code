/** Direct connections retain the open subcommand in print mode. */
export function needsSubcommands(argv: readonly string[]): boolean {
  const print = argv.includes('-p') || argv.includes('--print')
  return (
    !print ||
    argv.some(arg => arg.startsWith('cc://') || arg.startsWith('cc+unix://'))
  )
}
