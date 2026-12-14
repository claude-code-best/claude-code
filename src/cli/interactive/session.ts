import type { Root } from '@anthropic/ink'
import type React from 'react'
import { gracefulShutdown } from '../../utils/gracefulShutdown.js'
import { startDeferredPrefetches } from '../startup/deferredPrefetches.js'

/**
 * Render the main UI into the root and wait for it to exit.
 * Handles the common epilogue: start deferred prefetches, wait for exit, graceful shutdown.
 */
export async function renderAndRun(
  root: Root,
  element: React.ReactNode,
): Promise<void> {
  root.render(element)
  startDeferredPrefetches()
  await root.waitUntilExit()
  await gracefulShutdown(0)
}
