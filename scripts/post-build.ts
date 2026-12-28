#!/usr/bin/env bun
/**
 * Post-build processing shared by Bun and Vite.
 *
 * 1. Patch globalThis.Bun destructuring in third-party deps for Node.js compat
 * 2. Copy native addon files
 * 3. Generate dual entry points (cli-bun.js, cli-node.js)
 */
import { readdir, readFile, writeFile, cp } from 'node:fs/promises'
import { chmodSync, existsSync } from 'node:fs'
import { join } from 'node:path'

export async function postBuild(outdir = 'dist'): Promise<void> {
  // Step 1: Patch globalThis.Bun destructuring in ALL output files
  // Vite enables minification, which strips the spaces around `=` and `{`.
  // Keep the pattern whitespace-insensitive so the Node entry point is
  // actually patched in published bundles. Only the initializer is replaced:
  // a lookahead (instead of consuming `;?`) preserves the declaration's
  // existing separator, so multi-declarator statements like
  // `var{spawn}=globalThis.Bun,next=1;` stay syntactically valid, and
  // continuation initializers such as `globalThis.Bun||{}` are not matched.
  const BUN_DESTRUCTURE =
    /var\s*\{([^}]+)\}\s*=\s*globalThis\.Bun(?=[,;)\]}:\s]|$)/g
  const BUN_DESTRUCTURE_SAFE =
    'var {$1} = typeof globalThis.Bun !== "undefined" ? globalThis.Bun : {}'

  const chunksDir = join(outdir, 'chunks')
  const folders = existsSync(chunksDir) ? [outdir, chunksDir] : [outdir]
  let bunPatched = 0
  let jsFiles = 0
  for (const folder of folders) {
    for (const file of await readdir(folder)) {
      if (!file.endsWith('.js')) continue
      jsFiles++
      const filePath = join(folder, file)
      const content = await readFile(filePath, 'utf-8')
      const patched = content.replace(BUN_DESTRUCTURE, BUN_DESTRUCTURE_SAFE)
      if (patched === content) continue
      await writeFile(filePath, patched)
      bunPatched++
    }
  }

  // Step 2: Copy native addon files
  const audioCaptureDir = join(outdir, 'vendor', 'audio-capture')
  await cp('vendor/audio-capture', audioCaptureDir, {
    recursive: true,
  })
  console.log(`Copied vendor/audio-capture/ → ${audioCaptureDir}/`)

  const ripgrepDir = join(outdir, 'vendor', 'ripgrep')
  if (existsSync('src/utils/vendor/ripgrep')) {
    await cp('src/utils/vendor/ripgrep', ripgrepDir, {
      recursive: true,
    })
    console.log(`Copied src/utils/vendor/ripgrep/ → ${ripgrepDir}/`)
  } else {
    // postinstall treats a failed ripgrep download as non-fatal; don't fail
    // the whole release build because of it (runtime falls back to system rg).
    console.warn(
      'Warning: src/utils/vendor/ripgrep/ not found; skipping vendored ripgrep',
    )
  }

  // Step 3: Generate dual entry points
  const cliBun = join(outdir, 'cli-bun.js')
  const cliNode = join(outdir, 'cli-node.js')

  await writeFile(cliBun, '#!/usr/bin/env bun\nimport "./cli.js"\n')
  await writeFile(cliNode, '#!/usr/bin/env node\nimport "./cli.js"\n')

  chmodSync(cliBun, 0o755)
  chmodSync(cliNode, 0o755)

  console.log(
    `Post-build complete: patched ${bunPatched} Bun destructure across ${jsFiles} files, generated entry points`,
  )
}

if (import.meta.main) await postBuild()
