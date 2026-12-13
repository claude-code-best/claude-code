import { beforeAll, expect, test } from 'bun:test'
import { join } from 'node:path'
import { cli, ensureBundle, isolatedProject } from './harness.js'
import { anthropicEvents, fixture, model } from './provider.js'
import { withTerminal } from './terminal.js'

beforeAll(ensureBundle, 120_000)

test.skipIf(process.platform === 'win32')(
  'transcript search finds the submitted prompt and resets on re-entry',
  async () => {
    using project = isolatedProject()
    const prompt = 'hello terminal'
    const reply = 'REPL fixture response'
    using endpoint = fixture('/v1/messages', () => anthropicEvents(reply))
    await Bun.write(
      join(project.env.CLAUDE_CONFIG_DIR, '.claude.json'),
      JSON.stringify({
        hasCompletedOnboarding: true,
        theme: 'dark',
        projects: { [project.cwd]: { hasTrustDialogAccepted: true } },
        customApiKeyResponses: {
          approved: [endpoint.env.ANTHROPIC_API_KEY],
          rejected: [],
        },
      }),
    )
    await withTerminal(
      project,
      cli,
      async frame => {
        // The live prompt uses a non-breaking space. History uses a plain space.
        const input = '❯\u00a0'
        const toggle = '\x0f'
        await frame('', input)
        await frame(prompt, input + prompt)
        // Streaming output can paint before the completed turn reaches history.
        // A transcript opened mid-turn intentionally freezes the earlier messages.
        const response = await frame(
          '\r',
          /● REPL fixture response(?!.*esc to interrupt)/s,
        )
        expect(response.text).toContain('❯ ' + prompt)
        expect(
          endpoint.requests.some(request =>
            JSON.stringify(request).includes(prompt),
          ),
        ).toBe(true)

        const history = await frame(
          toggle,
          /REPL fixture response.*Showing detailed transcript/s,
        )
        expect(history.text).toContain(reply)
        await frame('/', /^ {2}\/ *$/m)
        await frame('hello', /^ {2}\/hello +1\/1 *$/m)
        const selected = await frame('\r', 'n/N to navigate')
        expect(selected.text).toContain('1/1')

        const main = await frame(toggle, input)
        expect(main.text).not.toContain('Showing detailed transcript')
        const reopened = await frame(
          toggle,
          /REPL fixture response.*↑↓ scroll/s,
        )
        expect(reopened.text).not.toContain('1/1')
        expect(reopened.text).toContain(reply)
      },
      ['--strict-mcp-config', '--model', model],
      {
        ...endpoint.env,
        CLAUDE_CODE_NO_FLICKER: '1',
      },
    )
  },
  60_000,
)
