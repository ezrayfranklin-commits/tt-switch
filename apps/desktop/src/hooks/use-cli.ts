import { QueryClient, useQuery } from "@tanstack/react-query"

export const queryClient = new QueryClient({
  defaultOptions: {
    // The CLI is local and cheap; keep data fresh but do not hammer it on focus changes.
    queries: { retry: false, refetchOnWindowFocus: false, staleTime: 2_000 },
  },
})

/** One CLI query through TanStack Query. `key` identifies the data (e.g. ["route", capId, strategy]). */
export function useCli<T>(key: readonly unknown[], load: () => Promise<T>, opts: { enabled?: boolean } = {}) {
  const q = useQuery({ queryKey: key, queryFn: load, enabled: opts.enabled })
  return {
    data: q.data ?? null,
    error: q.error ? errorText(q.error) : null,
    loading: q.isFetching,
    reload: async () => {
      await q.refetch()
    },
  }
}

export function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}
