import { logForDebugging } from '../debug.js'
import { env } from '../env.js'
import { envDynamic } from '../envDynamic.js'

type Architecture = 'x64' | 'arm64'
type NativePlatform =
  | `${typeof env.platform}-${Architecture}`
  | `linux-${Architecture}-musl`

/** The registry keys and local installer must select the same native binary. */
export function resolveNativePlatform(
  os: typeof env.platform,
  arch: string,
  isMusl: () => boolean,
): NativePlatform {
  if (arch !== 'x64' && arch !== 'arm64') {
    logForDebugging(`Native installer does not support architecture: ${arch}`, {
      level: 'error',
    })
    throw new Error(`Unsupported architecture: ${arch}`)
  }
  return os === 'linux' && isMusl() ? `linux-${arch}-musl` : `${os}-${arch}`
}

export function getPlatform(): NativePlatform {
  return resolveNativePlatform(
    env.platform,
    process.arch,
    envDynamic.isMuslEnvironment,
  )
}

export function getBinaryName(platform: string): string {
  return platform.startsWith('win32') ? 'claude.exe' : 'claude'
}
