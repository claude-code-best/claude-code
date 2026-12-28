import { join } from 'node:path'
import type { Browser } from 'playwright-core'

const origin = 'http://127.0.0.1'
const otherToken = 'sample-review-profile'
const environments = [
  {
    id: 'dev',
    machine_name: 'Studio',
    directory: '/work/agent',
    branch: 'main',
    status: 'active',
  },
  {
    id: 'ci',
    machine_name: 'Runner',
    directory: '/work/docs',
    branch: 'preview',
    status: 'idle',
    worker_type: 'acp',
  },
]
const sessions = [
  {
    id: 'session_docs',
    title: 'Check reference links',
    updated_at: 1789981200,
    status: 'idle',
    source: 'acp',
  },
  {
    id: 'session_cli',
    title: 'Review CLI changes',
    updated_at: 1789987400,
    status: 'running',
  },
]

export async function webScreens(browser: Browser, dist: string) {
  const screens = new Map<string, Buffer>()
  for (const [name, viewport] of [
    ['desktop', { width: 1440, height: 900 }],
    ['mobile', { width: 390, height: 844 }],
  ] as const) {
    const page = await browser.newPage({
      viewport,
      deviceScaleFactor: 1,
      locale: 'en-US',
      timezoneId: 'UTC',
      colorScheme: name === 'mobile' ? 'dark' : 'light',
      reducedMotion: 'reduce',
      serviceWorkers: 'block',
    })
    const errors: string[] = []
    page.setDefaultTimeout(12000)
    page.on('pageerror', error => errors.push(error.message))
    try {
      // This context has no external routes. Resources, account fixtures and
      // API responses are fulfilled locally, including after the token reload.
      await page.route('**/*', async route => {
        const request = route.request()
        const url = new URL(request.url())
        if (url.origin !== origin) return route.abort()
        if (url.pathname === '/code/')
          return route.fulfill({ path: join(dist, 'index.html') })
        if (/^\/code\/assets\/[\w.-]+$/.test(url.pathname))
          return route.fulfill({ path: join(dist, url.pathname.slice(6)) })
        if (url.pathname === '/web/sessions/all')
          return route.fulfill({ json: sessions })
        if (url.pathname === '/web/environments')
          return route.fulfill({ json: environments })
        if (url.pathname === '/web/sessions/session_cli')
          return route.fulfill({ json: sessions[1] })
        if (url.pathname === '/web/bind') return route.fulfill({ json: {} })
        if (url.pathname === '/web/sessions/session_cli/history')
          return route.fulfill({
            json: {
              events: [
                {
                  id: 'q',
                  type: 'user',
                  seqNum: 1,
                  payload: { content: 'Which commands changed?' },
                },
              ],
            },
          })
        if (
          url.pathname === '/web/sessions/session_cli/events' &&
          request.method() === 'GET'
        ) {
          const events = ['The CLI now lists ', 'two optional flags.'].map(
            (content, i) => ({
              id: 'm' + i,
              type: 'assistant',
              seqNum: i + 2,
              payload: { content },
            }),
          )
          return route.fulfill({
            contentType: 'text/event-stream',
            body:
              'retry: 300000\n\n' +
              events.map(e => 'data: ' + JSON.stringify(e) + '\n\n').join(''),
          })
        }
        errors.push('Unexpected local route ' + url.pathname)
        return route.fulfill({ status: 404 })
      })
      await page.addInitScript(() => {
        document.addEventListener(
          'DOMContentLoaded',
          () => {
            const style = document.createElement('style')
            style.textContent =
              '*, *::before, *::after { animation: none !important; transition: none !important; caret-color: transparent !important; }'
            document.head.appendChild(style)
          },
          { once: true },
        )
        if (!localStorage.getItem('rcs_uuid'))
          localStorage.setItem('rcs_uuid', 'fixture-studio-user')
      })
      const snapshot = async (label: string) => {
        await page.mouse.move(1, 1)
        await page.evaluate(async () => {
          await document.fonts.ready
          await new Promise<void>(done =>
            requestAnimationFrame(() => requestAnimationFrame(() => done())),
          )
        })
        if (
          await page.evaluate(
            () => document.documentElement.scrollWidth > innerWidth,
          )
        )
          throw new Error(
            'Unexpected horizontal page scroll: ' + name + ' ' + label,
          )
        screens.set(
          name + '-' + label,
          await page.screenshot({ animations: 'disabled', caret: 'hide' }),
        )
      }
      await page.goto(origin + '/code/')
      await page.getByText('Review CLI changes').waitFor()
      await page.getByText('Studio', { exact: true }).waitFor()
      await snapshot('dashboard')

      await page.getByRole('button', { name: '+ New Session' }).click()
      const dialog = page.getByRole('dialog')
      await dialog.getByPlaceholder('My session').fill('Release review')
      await dialog.getByRole('combobox').selectOption('dev')
      await snapshot('new-session')
      await dialog.getByRole('button', { name: 'Cancel' }).click()
      await dialog.waitFor({ state: 'hidden' })

      await page.getByTitle('Token Manager').click()
      await dialog.getByPlaceholder('API Token').fill(otherToken)
      await dialog.getByPlaceholder('Label (optional)').fill('Review')
      await dialog.getByPlaceholder('Label (optional)').press('Enter')
      const profile = dialog.getByRole('button', { name: /Review/ })
      await profile.waitFor()
      if ((await dialog.innerText()).includes(otherToken))
        throw new Error('Token value is visible')
      await snapshot('tokens')
      const refreshed = page.waitForRequest(
        request =>
          new URL(request.url()).pathname === '/web/sessions/all' &&
          request.headers().authorization === 'Bearer ' + otherToken,
      )
      await Promise.all([refreshed, profile.click()])
      await page.getByText('Review CLI changes').waitFor()
      await page.getByTitle('Token Manager').click()
      await page
        .getByRole('dialog')
        .getByRole('button', { name: /Review/ })
        .waitFor()
      await snapshot('switched')
      await page.keyboard.press('Escape')
      await dialog.waitFor({ state: 'hidden' })
      await page.getByRole('button', { name: /Review CLI changes/ }).click()
      await page.waitForURL(origin + '/code/session_cli')
      await page.getByText('Which commands changed?', { exact: true }).waitFor()
      await page
        .getByText('The CLI now lists two optional flags.', { exact: true })
        .waitFor()
      await snapshot('session')
      await page.goBack()
      await page.waitForURL(origin + '/code/')
      await page.getByText('Review CLI changes').waitFor()
      if (errors.length) throw new Error(errors.join('\n'))
    } finally {
      await page.close()
    }
  }
  return screens
}
