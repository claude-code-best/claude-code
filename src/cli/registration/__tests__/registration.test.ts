import { describe, expect, test } from 'bun:test'
import { Command } from '@commander-js/extra-typings'
import { registerAuthCommands } from '../auth.js'
import { registerAutonomyCommands } from '../autonomy.js'
import { createSortedHelpConfig } from '../help.js'
import { registerPluginCommands } from '../plugins.js'
import { needsSubcommands } from '../routing.js'
import { registerSessionOptions } from '../sessionOptions.js'

describe('CLI registration', () => {
  test('print skips command discovery except for direct connections', () => {
    expect(needsSubcommands([])).toBe(true)
    expect(needsSubcommands(['plugin', 'list'])).toBe(true)
    expect(needsSubcommands(['-p', 'mcp'])).toBe(false)
    expect(needsSubcommands(['--print', 'auth'])).toBe(false)
    expect(needsSubcommands(['open', 'cc://localhost', '-p'])).toBe(true)
    expect(needsSubcommands(['--print', 'cc+unix:///tmp/session'])).toBe(true)
  })

  test('session options honor advisor availability and keep identity flags hidden', () => {
    const cli = new Command()
    registerSessionOptions(cli, true)
    cli.parseOptions(['-w', 'topic', '--agent-id', 'a1', '--advisor', 'opus'])
    expect(cli.opts()).toMatchObject({
      worktree: 'topic',
      agentId: 'a1',
      advisor: 'opus',
    })
    expect(cli.helpInformation()).not.toContain('--agent-id')
    expect(cli.helpInformation()).not.toContain('--advisor')
    const restricted = new Command()
    registerSessionOptions(restricted, false)
    expect(restricted.options.map(option => option.long)).not.toContain(
      '--advisor',
    )
  })

  test('sorts help by the long name even if the short aliases sort differently', () => {
    const cli = new Command().configureHelp(createSortedHelpConfig())
    cli.option('-a, --zulu').option('-z, --alpha')
    const help = cli.helpInformation()
    expect(help).toContain('--alpha')
    expect(help.indexOf('--alpha')).toBeLessThan(help.indexOf('--zulu'))
  })

  test('plugin aliases, default scope and hidden flags are local to their command', () => {
    const cli = new Command()
    registerPluginCommands(cli)
    const [plugin] = cli.commands
    expect(plugin.aliases()).toEqual(['plugins'])
    const install = plugin.commands.find(
      command => command.name() === 'install',
    )
    expect(install?.aliases()).toContain('i')
    expect(install?.opts()).toMatchObject({ scope: 'user' })
    const uninstall = plugin.commands.find(
      command => command.name() === 'uninstall',
    )
    expect(uninstall?.aliases()).toEqual(['remove', 'rm'])
    uninstall?.parseOptions(['--keep-data', '--cowork'])
    expect(uninstall?.opts()).toMatchObject({ keepData: true, cowork: true })
    expect(uninstall?.helpInformation()).not.toContain('--cowork')
    expect(install?.opts()).not.toHaveProperty('cowork')
    const marketplace = plugin.commands.find(
      command => command.name() === 'marketplace',
    )
    expect(marketplace?.commands.map(command => command.name())).toEqual([
      'add',
      'list',
      'remove',
      'update',
    ])
  })

  test('independent groups preserve nested command trees and action flags', () => {
    const cli = new Command()
    registerAuthCommands(cli)
    registerAutonomyCommands(cli)
    const [auth, autonomy] = cli.commands
    expect(auth.commands.map(command => command.name())).toEqual([
      'login',
      'status',
      'logout',
    ])
    const [login] = auth.commands
    login.parseOptions(['--email', 'sample@example.org', '--sso'])
    expect(login.opts()).toMatchObject({
      email: 'sample@example.org',
      sso: true,
    })
    expect(autonomy.commands.map(command => command.name())).toEqual([
      'status',
      'runs',
      'flows',
      'flow',
    ])
    const [status, , , flow] = autonomy.commands
    expect(flow.commands.map(command => command.name())).toEqual([
      'cancel',
      'resume',
    ])
    status.parseOptions(['--deep'])
    expect(status.opts()).toMatchObject({ deep: true })
  })
})
