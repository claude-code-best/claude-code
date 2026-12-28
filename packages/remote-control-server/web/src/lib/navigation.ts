export type Page =
  | { kind: 'dashboard' }
  | { kind: 'session'; id: string }
  | { kind: 'direct'; url: string; token: string }

export const dashboard: Page = { kind: 'dashboard' }

function parseDirect(raw: string): Page | undefined {
  try {
    const data: unknown = JSON.parse(raw)
    if (
      typeof data === 'object' &&
      data !== null &&
      'url' in data &&
      typeof data.url === 'string' &&
      data.url &&
      'token' in data &&
      typeof data.token === 'string' &&
      data.token
    ) {
      return { kind: 'direct', url: data.url, token: data.token }
    }
  } catch {
    // A stale, invalid handoff must not block opening a session.
  }
  return undefined
}

/** Decode one navigation atomically. Identity imports precede any session binding. */
export function resolveNavigation(href: string, handoff: string | null) {
  const url = new URL(href)
  const query = url.searchParams
  const uuid = query.get('uuid')
  if (uuid) query.delete('uuid')
  const consume = query.get('acp') === '1' && handoff !== null
  const direct = consume ? parseDirect(handoff) : undefined
  if (direct) query.delete('acp')
  const bind = direct ? null : query.get('sid') || null
  const id = bind ?? url.pathname.match(/^\/code\/([^/]+)/)?.[1]
  const page: Page = direct ?? (id ? { kind: 'session', id } : dashboard)
  const replace = bind ? '/code/' + bind : uuid || direct ? url.href : null
  return { uuid, consume, bind, replace, page }
}
