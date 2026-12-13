import type { RuntimePorts } from 'src/core/ports/runtime.js'

/** Keep a usable display path when a mounted volume rejects realpath. */
export function resolveProjectDirectory(
  runtime: Pick<RuntimePorts, 'currentDirectory' | 'canonicalize'>,
): string {
  const path = runtime.currentDirectory()
  if (!path) return ''
  const canonical = runtime.canonicalize(path)
  return (canonical.ok ? canonical.value : path).normalize('NFC')
}
