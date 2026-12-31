import { queryOptions, useQuery } from '@tanstack/react-query'
import { runSparqlQuery, type SparqlTable } from './sageBrainApi'

// The graph changes only when a source publishes a new snapshot
const SPARQL_STALE_TIME_MS = 60 * 60 * 1000

/** Query options that run `query` and cache its result, for `useQuery` and `useQueries` */
export function getSparqlQueryOptions(query: string, accessToken: string) {
  return queryOptions({
    queryKey: ['sageBrain', 'sparql', query],
    queryFn: () => runSparqlQuery(query, accessToken),
    staleTime: SPARQL_STALE_TIME_MS,
    // A failed job has already polled for up to minutes, so a retry would repeat that wait
    retry: false,
  })
}

/**
 * Runs a SPARQL query when the component mounts and caches its result.
 *
 * @param select turns the result into what the caller shows. Pass a stable function so the selected
 *   value keeps its identity between renders.
 */
export function useSparqlQuery<T>(
  query: string,
  accessToken: string,
  select: (table: SparqlTable) => T,
) {
  return useQuery({ ...getSparqlQueryOptions(query, accessToken), select })
}
