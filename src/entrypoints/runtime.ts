/**
 * Runtime bootstrap helpers used by the CLI entrypoint.
 *
 * Keeping environment setup in small, side-effect-free functions makes the
 * entrypoint easy to exercise without importing the full command tree.
 */

export interface RuntimeMacro {
  VERSION: string
  BUILD_TIME: string
  FEEDBACK_CHANNEL: string
  ISSUES_EXPLAINER: string
  NATIVE_PACKAGE_URL: string
  PACKAGE_URL: string
  VERSION_CHANGELOG: string
}

type RuntimeGlobal = typeof globalThis & {
  MACRO?: RuntimeMacro
}

const DEFAULT_VERSION = '2.1.888'

/** Install the development fallback when Bun did not inject MACRO constants. */
export function installMacroFallback(
  env: NodeJS.ProcessEnv = process.env,
  now: () => string = () => new Date().toISOString(),
): void {
  const runtime = globalThis as RuntimeGlobal
  if (runtime.MACRO !== undefined) {
    return
  }

  Object.defineProperty(runtime, 'MACRO', {
    configurable: true,
    enumerable: false,
    value: {
      VERSION: env.CLAUDE_CODE_VERSION || DEFAULT_VERSION,
      BUILD_TIME: now(),
      FEEDBACK_CHANNEL: '',
      ISSUES_EXPLAINER: '',
      NATIVE_PACKAGE_URL: '',
      PACKAGE_URL: '',
      VERSION_CHANGELOG: '',
    } satisfies RuntimeMacro,
    writable: true,
  })
}

/**
 * Make nested development launches interactive when explicitly requested.
 * Streams are changed best-effort because some platforms expose read-only
 * `isTTY` properties.
 */
export function configureInteractiveStreams(
  enabled: boolean,
  streams: readonly (NodeJS.ReadStream | NodeJS.WriteStream)[] = [
    process.stdin,
    process.stdout,
    process.stderr,
  ],
): void {
  if (!enabled) {
    return
  }

  for (const stream of streams) {
    if (stream.isTTY) {
      continue
    }

    try {
      Object.defineProperty(stream, 'isTTY', {
        configurable: true,
        value: true,
      })
    } catch {
      // Some hosts expose a non-configurable isTTY property.
    }
  }
}

/** Apply process-level defaults required by the CLI runtime. */
export function configureRuntimeEnvironment(
  env: NodeJS.ProcessEnv = process.env,
): void {
  // Avoid corepack modifying users' package.json during nested launches.
  env.COREPACK_ENABLE_AUTO_PIN = '0'

  // CCR containers reserve enough heap for long-running sessions.
  if (env.CLAUDE_CODE_REMOTE !== 'true') {
    return
  }

  const existingNodeOptions = env.NODE_OPTIONS?.trim()
  env.NODE_OPTIONS = existingNodeOptions
    ? `${existingNodeOptions} --max-old-space-size=8192`
    : '--max-old-space-size=8192'
}
