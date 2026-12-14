import type { Command } from '@commander-js/extra-typings'
import { feature } from 'bun:bundle'
import { connectCliSession, DirectConnectError } from '../handlers/connect.js'

export function registerConnectionCommands(
  program: Command,
  dangerouslySkipPermissions?: boolean,
): void {
  // claude server
  if (feature('DIRECT_CONNECT')) {
    program
      .command('server')
      .description('Start a Claude Code session server')
      .option('--port <number>', 'HTTP port', '0')
      .option('--host <string>', 'Bind address', '0.0.0.0')
      .option('--auth-token <token>', 'Bearer token for auth')
      .option('--unix <path>', 'Listen on a unix domain socket')
      .option(
        '--workspace <dir>',
        'Default working directory for sessions that do not specify cwd',
      )
      .option(
        '--idle-timeout <ms>',
        'Idle timeout for detached sessions in ms (0 = never expire)',
        '600000',
      )
      .option(
        '--max-sessions <n>',
        'Maximum concurrent sessions (0 = unlimited)',
        '32',
      )
      .action(async opts => {
        const { serveSessions } = await import('../handlers/server.js')
        await serveSessions(opts)
      })
  }

  // `claude ssh <host> [dir]` — registered here only so --help shows it.
  // The actual interactive flow is handled by early argv rewriting in main()
  // (parallels the DIRECT_CONNECT/cc:// pattern above). If commander reaches
  // this action it means the argv rewrite didn't fire (e.g. user ran
  // `claude ssh` with no host) — just print usage.
  if (feature('SSH_REMOTE')) {
    program
      .command('ssh <host> [dir]')
      .description(
        'Run Claude Code on a remote host over SSH. Deploys the binary and ' +
          'tunnels API auth back through your local machine — no remote setup needed.',
      )
      .option(
        '--permission-mode <mode>',
        'Permission mode for the remote session',
      )
      .option(
        '--dangerously-skip-permissions',
        'Skip all permission prompts on the remote (dangerous)',
      )
      .option(
        '--remote-bin <command>',
        'Custom remote binary command (skips probe/deploy). ' +
          "Example: --remote-bin 'bun /path/to/project/dist/cli.js'",
      )
      .option(
        '--local',
        'e2e test mode — spawn the child CLI locally (skip ssh/deploy). ' +
          'Exercises the auth proxy and unix-socket plumbing without a remote host.',
      )
      .action(async () => {
        // Argv rewriting in main() should have consumed `ssh <host>` before
        // commander runs. Reaching here means host was missing or the
        // rewrite predicate didn't match.
        process.stderr.write(
          'Usage: claude ssh <user@host | ssh-config-alias> [dir]\n\n' +
            "Runs Claude Code on a remote Linux host. You don't need to install\n" +
            'anything on the remote or run `claude auth login` there — the binary is\n' +
            'deployed over SSH and API auth tunnels back through your local machine.\n',
        )
        process.exit(1)
      })
  }

  // claude connect — subcommand only handles -p (headless) mode.
  // Interactive mode (without -p) is handled by early argv rewriting in main()
  // which redirects to the main command with full TUI support.
  if (feature('DIRECT_CONNECT')) {
    program
      .command('open <cc-url>')
      .description(
        'Connect to a Claude Code server (internal — use cc:// URLs)',
      )
      .option('-p, --print [prompt]', 'Print mode (headless)')
      .option(
        '--output-format <format>',
        'Output format: text, json, stream-json',
        'text',
      )
      .action(
        async (
          ccUrl: string,
          opts: {
            print?: string | true
            outputFormat?: string
          },
        ) => {
          const { parseConnectUrl } = await import(
            '../../server/parseConnectUrl.js'
          )
          const { serverUrl, authToken } = parseConnectUrl(ccUrl)

          let connectConfig
          try {
            connectConfig = await connectCliSession({
              serverUrl,
              authToken,
              dangerouslySkipPermissions,
            })
          } catch (err) {
            console.error(
              err instanceof DirectConnectError ? err.message : String(err),
            )
            process.exit(1)
          }

          const { runConnectHeadless } = await import(
            '../../server/connectHeadless.js'
          )

          const prompt = typeof opts.print === 'string' ? opts.print : ''
          const interactive = opts.print === true
          await runConnectHeadless(
            connectConfig,
            prompt,
            opts.outputFormat,
            interactive,
          )
        },
      )
  }
}
