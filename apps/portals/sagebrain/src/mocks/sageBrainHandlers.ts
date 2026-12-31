import { http, HttpResponse } from 'msw'
import type { SparqlTable } from '@/api/sageBrainApi'

export const QUERY_URL = `${import.meta.env.VITE_SAGEBRAIN_API_URL}/query`

function toSparqlResultsJson({ columns, rows }: SparqlTable) {
  return {
    head: { vars: columns },
    results: {
      bindings: rows.map(row =>
        Object.fromEntries(
          Object.entries(row).map(([column, value]) => [
            column,
            { type: 'literal', value },
          ]),
        ),
      ),
    },
  }
}

/**
 * Handlers for /query jobs that complete on their first poll.
 *
 * @param result the table every job returns, or a function that picks the table for each job's query
 */
export function getQueryJobHandlers(
  result: SparqlTable | ((query: string) => SparqlTable),
) {
  const getTable = typeof result === 'function' ? result : () => result
  // A job's ID is its query's position in this list
  const queries: string[] = []
  return [
    http.post(QUERY_URL, async ({ request }) => {
      const { query } = (await request.json()) as { query: string }
      queries.push(query)
      return HttpResponse.json(
        { job_id: String(queries.length - 1), status: 'pending' },
        { status: 202 },
      )
    }),
    http.get(`${QUERY_URL}/:jobId`, ({ params }) =>
      HttpResponse.json({
        job_id: params.jobId,
        status: 'complete',
        results: JSON.stringify(
          toSparqlResultsJson(getTable(queries[Number(params.jobId)])),
        ),
      }),
    ),
  ]
}
