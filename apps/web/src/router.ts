import { QueryClient } from '@tanstack/react-query'
import { createRouter, defaultStringifySearch } from '@tanstack/react-router'
import { shouldRetry } from './api/client'
import { CONTENT_ID } from './app/Frame'
import { NotFound } from './app/NotFound'
import { routeTree } from './routeTree.gen'

/**
 * The query string as the router writes it by default, with `:` and `,` left as they are (a query
 * may hold both, RFC 3986 §3.4), so a shared arena link reads `?b=roster:dwarf,roster:paper`.
 */
export function stringifySearch(search: Record<string, unknown>): string {
  return defaultStringifySearch(search).replace(/%3A/gi, ':').replace(/%2C/gi, ',')
}

export function createAppRouter(queryClient: QueryClient) {
  return createRouter({
    routeTree,
    context: { queryClient },
    stringifySearch,
    defaultPreload: 'intent',
    // A link the page scrolls under a still pointer is no intent: the editor's chunks came with a
    // scroll past its link, and their parse with it.
    defaultPreloadDelay: 120,
    // The query cache holds loader data; the router need not hold it twice.
    defaultPreloadStaleTime: 0,
    scrollRestoration: true,
    // The page scrolls in the frame's `<main>`, not the window. Without this the router carries the
    // last page's offset over to the next one: from the foot of the home page, the arena opens at
    // its footer. Back and forward still restore the offset each entry had.
    scrollToTopSelectors: [`#${CONTENT_ID}`],
    // A child that finds nothing (an unknown docs page) says so inside its parent's chrome.
    defaultNotFoundComponent: NotFound,
  })
}

export function createQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { staleTime: 30_000, refetchOnWindowFocus: false, retry: shouldRetry },
    },
  })
}

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof createAppRouter>
  }
  interface StaticDataRouteOption {
    /** False: the route draws its own page chrome, outside the app's frame (the gallery). */
    frame?: boolean | undefined
  }
}
