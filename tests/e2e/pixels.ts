import { strict as assert } from 'node:assert'
import { createHash } from 'node:crypto'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium, type Browser } from 'playwright-core'
import sharp from 'sharp'
import { fixtures, reports } from './harness.js'
import { webScreens } from './web.js'

const root = resolve(import.meta.dir, '../..')
const webDir = 'packages/remote-control-server/web/dist'
const executablePath =
  process.env.CHROMIUM_PATH ||
  Bun.which('chromium') ||
  chromium.executablePath()
const pixels = join(reports, 'pixels')
const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')
async function diff(name: string, before: Buffer, after: Buffer) {
  const unpack = (bytes: Buffer) =>
    sharp(bytes).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  const a = await unpack(before)
  const b = await unpack(after)
  const { width, height } = a.info
  assert.equal(width, b.info.width)
  assert.equal(height, b.info.height)
  let changedPixels = 0
  for (let pos = 0; pos < a.data.length; pos += 4) {
    if (a.data.readUInt32LE(pos) !== b.data.readUInt32LE(pos)) changedPixels++
  }
  await Bun.write(join(pixels, name + '-before.png'), before)
  await Bun.write(join(pixels, name + '-after.png'), after)
  console.log(name, width, height, changedPixels)
  return {
    name,
    width,
    height,
    changedPixels,
    beforeSha256: hash(before),
    afterSha256: hash(after),
  }
}

async function terminalScreens(browser: Browser) {
  const results = []
  const page = await browser.newPage({
    viewport: { width: 1920, height: 1100 },
    deviceScaleFactor: 1,
  })
  try {
    await page.goto(pathToFileURL(join(reports, 'onboarding.html')).href)
    await page.evaluate(async () => {
      await document.fonts.ready
    })
    const sections = await page.locator('section').all()
    assert.equal(sections.length, 4)
    for (const [index, section] of sections.entries()) {
      const panes = section.locator('pre')
      assert.equal(await panes.count(), 2)
      assert.ok(
        await panes.evaluateAll(elements =>
          elements.every(el => el.clientWidth === el.scrollWidth),
        ),
      )
      const before = await panes.nth(0).screenshot()
      const after = await panes.nth(1).screenshot()
      results.push(await diff('terminal-' + index, before, after))
    }
  } finally {
    await page.close()
  }
  return results
}

const browser = await chromium.launch({
  executablePath,
  headless: true,
  args: [
    '--disable-gpu',
    '--disable-partial-raster',
    '--num-raster-threads=1',
    '--run-all-compositor-stages-before-draw',
  ],
})
try {
  if (process.argv[2] === '--record-web') {
    const baseline = process.argv[3]
    if (!baseline)
      throw new Error('Specify a separate checkout for the baseline.')
    const captures = await webScreens(browser, resolve(baseline, webDir))
    for (const [name, png] of captures)
      await Bun.write(join(fixtures, 'web', name + '.png'), png)
    console.log('Captured', captures.size, 'reference views', browser.version())
  } else {
    const results = await terminalScreens(browser)
    const captures = await webScreens(browser, resolve(root, webDir))
    for (const [name, after] of captures) {
      const before = Buffer.from(
        await Bun.file(join(fixtures, 'web', name + '.png')).arrayBuffer(),
      )
      results.push(await diff(name, before, after))
    }
    const differences = results.filter(result => result.changedPixels)
    const summary = {
      chromium: browser.version(),
      reference: 'efa7c233',
      results,
    }
    await Bun.write(
      join(reports, 'pixels.json'),
      JSON.stringify(summary, null, 2) + '\n',
    )
    const html =
      '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Claude Code · 视觉验收</title>' +
      '<style>body{background:#f7f6f2;color:#262321;max-width:1850px;margin:auto;padding:24px;font:15px system-ui,sans-serif}h1{font-size:26px}section{background:white;padding:18px;margin-top:24px;border:1px solid #ddd8cf;border-radius:12px}h2{font:600 18px system-ui;margin:0 0 12px}small{font-weight:400;color:#615d55}div{display:grid;grid-template-columns:1fr 1fr;gap:16px}figure{margin:0}figcaption{margin-bottom:10px}img{width:100%;max-width:var(--w);border:1px solid #dedbd6;border-radius:6px}@media(max-width:800px){div{grid-template-columns:100%}}</style>' +
      '<body><h1>Claude Code · 视觉验收</h1><p>Chromium ' +
      browser.version() +
      ' · 终端 ANSI 回放与 Web 截图 · ' +
      results.length +
      ' 组对比，' +
      differences.length +
      ' 组有差异</p>' +
      results
        .map(
          ({ name, width, height, changedPixels }) =>
            '<section><h2>' +
            name +
            ' <small>' +
            width +
            ' × ' +
            height +
            ' · ' +
            changedPixels +
            ' 个像素不同</small></h2><div>' +
            ['before', 'after']
              .map(
                side =>
                  '<figure><figcaption>' +
                  (side === 'before' ? '原版 efa7c233' : '当前构建') +
                  '</figcaption><a href="pixels/' +
                  name +
                  '-' +
                  side +
                  '.png"><img style="--w:' +
                  width +
                  'px" src="pixels/' +
                  name +
                  '-' +
                  side +
                  '.png" alt="' +
                  name +
                  ' ' +
                  side +
                  '"></a></figure>',
              )
              .join('') +
            '</div></section>',
        )
        .join('') +
      '</body></html>'
    await Bun.write(join(reports, 'pixels.html'), html)
    assert.equal(results.length, 14)
    assert.equal(
      differences.length,
      0,
      'Pixel mismatches. See artifacts/e2e/pixels.html',
    )
  }
} finally {
  await browser.close()
}
