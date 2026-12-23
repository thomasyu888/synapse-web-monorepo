import { useQuery } from '@tanstack/react-query'
import { runSparqlQuery, type SparqlTable } from './sageBrainApi'

// The graph changes only when a source publishes a new snapshot
const SPARQL_STALE_TIME_MS = 60 * 60 * 1000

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
  return useQuery({
    queryKey: ['sageBrain', 'sparql', query],
    queryFn: () => runSparqlQuery(query, accessToken),
    select,
    staleTime: SPARQL_STALE_TIME_MS,
    // A failed job has already polled for up to minutes, so a retry would repeat that wait
    retry: false,
  })
}
