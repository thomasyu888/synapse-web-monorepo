import { http, HttpResponse } from 'msw'
import type { SparqlTable } from '@/api/sageBrainApi'

export const QUERY_URL = `${import.meta.env.VITE_SAGEBRAIN_API_URL}/query`
const QUERY_JOB_ID = 'query-job'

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

/** Handlers for a /query job that completes on its first poll, with `table` as its result */
export function getQueryJobHandlers(table: SparqlTable) {
  return [
    http.post(QUERY_URL, () =>
      HttpResponse.json(
        { job_id: QUERY_JOB_ID, status: 'pending' },
        { status: 202 },
      ),
    ),
    http.get(`${QUERY_URL}/${QUERY_JOB_ID}`, () =>
      HttpResponse.json({
        job_id: QUERY_JOB_ID,
        status: 'complete',
        results: JSON.stringify(toSparqlResultsJson(table)),
      }),
    ),
  ]
}
