import { useEffect, useState } from 'react'

export type ViewKey = 'overview' | 'sales' | 'design' | 'assembly' | 'delivery'
export const VIEW_KEYS: ViewKey[] = ['overview', 'sales', 'design', 'assembly', 'delivery']

export interface Route { view: ViewKey; params: URLSearchParams }

function parse(): Route {
  const raw = window.location.hash.replace(/^#\/?/, '')
  const [path, query = ''] = raw.split('?')
  const view = (VIEW_KEYS as string[]).includes(path) ? (path as ViewKey) : 'overview'
  return { view, params: new URLSearchParams(query) }
}

/** Hash routing keeps every workbench and focused record linkable without a router dependency. */
export function useRoute(): Route {
  const [route, setRoute] = useState<Route>(parse)
  useEffect(() => {
    const onChange = () => setRoute(parse())
    window.addEventListener('hashchange', onChange)
    return () => window.removeEventListener('hashchange', onChange)
  }, [])
  return route
}

export function href(view: ViewKey, params?: Record<string, string | number | undefined>): string {
  const query = new URLSearchParams()
  Object.entries(params ?? {}).forEach(([key, value]) => { if (value !== undefined && value !== '') query.set(key, String(value)) })
  const qs = query.toString()
  return `#/${view}${qs ? `?${qs}` : ''}`
}

export function navigate(view: ViewKey, params?: Record<string, string | number | undefined>): void {
  window.location.hash = href(view, params)
}

/** Scrolls a focused record into view and flashes it once the target workbench has rendered it. */
export function useFocusTarget(focusKey: string | null, ready: boolean): void {
  useEffect(() => {
    if (!focusKey || !ready) return
    const timer = window.setTimeout(() => {
      const element = document.querySelector<HTMLElement>(`[data-focus="${CSS.escape(focusKey)}"]`)
      if (!element) return
      element.scrollIntoView({ behavior: 'smooth', block: 'center' })
      element.classList.remove('is-focused')
      void element.offsetWidth
      element.classList.add('is-focused')
    }, 80)
    return () => window.clearTimeout(timer)
  }, [focusKey, ready])
}
