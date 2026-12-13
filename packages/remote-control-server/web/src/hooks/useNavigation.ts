import { useCallback, useEffect, useState } from 'react'
import { apiBind, getUuid, setUuid } from '../api/client'
import { dashboard, resolveNavigation, type Page } from '../lib/navigation'

export function useNavigation() {
  const [page, setPage] = useState<Page>(dashboard)
  useEffect(() => {
    function sync() {
      getUuid()
      const url = new URL(window.location.href)
      const handoff =
        url.searchParams.get('acp') === '1'
          ? sessionStorage.getItem('acp_connection')
          : null
      const route = resolveNavigation(url.href, handoff)
      if (route.uuid) setUuid(route.uuid)
      if (route.consume) sessionStorage.removeItem('acp_connection')
      if (route.replace) window.history.replaceState(null, '', route.replace)
      setPage(route.page)
      if (route.bind) {
        void apiBind(route.bind).catch((error: unknown) =>
          console.warn('Failed to bind session:', error),
        )
      }
    }
    sync()
    window.addEventListener('popstate', sync)
    return () => window.removeEventListener('popstate', sync)
  }, [])
  const navigateToSession = useCallback((id: string) => {
    window.history.pushState(null, '', '/code/' + id)
    setPage({ kind: 'session', id })
  }, [])
  const navigateToDashboard = useCallback(() => {
    window.history.pushState(null, '', '/code/')
    setPage(dashboard)
  }, [])
  return { page, navigateToSession, navigateToDashboard }
}
