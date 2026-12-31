import { delay } from 'synapse-react-client/synapse-client/HttpClient'

export const SAGE_BRAIN_TEAM_URL = 'https://www.synapse.org/Team:3605470'
export const POLL_INTERVAL_MS = 2500
export const JOB_TIMEOUT_MS = 5 * 60 * 1000

/** `/query` runs read-only SPARQL; `/ask` runs the natural-language agent. */
export type SageBrainJobPath = '/query' | '/ask'

export type SageBrainJob = {
  job_id: string
  status: 'pending' | 'running' | 'complete' | 'error'
  error?: string
}

/** One step the `/ask` agent took: a SPARQL query it ran, or the start of that query's result. */
export type AgentStep = {
  type: 'tool_call' | 'tool_result'
  tool?: string
  sparql?: string
  /** The first 500 characters of the tool's result */
  preview?: string
  error?: string
}

export type AskJob = SageBrainJob & {
  status_detail?: string
  steps?: AgentStep[]
  /** Markdown, present once the job is complete */
  answer?: string
}

export class SageBrainApiError extends Error {
  status?: number

  constructor(message: string, status?: number) {
    super(message)
    this.name = 'SageBrainApiError'
    this.status = status
  }
}

export function getErrorMessage(status: number, detail?: string): string {
  if (status === 401 || status === 403) {
    return `Sage Brain is open to members of the Sage Brain team (${SAGE_BRAIN_TEAM_URL}). If you are a member, your session may have expired: sign out and sign in again.`
  }
  if (status === 429) {
    return 'Sage Brain is busy. Try again in a moment.'
  }
  if (status >= 500) {
    return 'Sage Brain is unavailable right now. Try again in a moment.'
  }
  return (
    detail ?? `Sage Brain returned an unexpected response (HTTP ${status}).`
  )
}

async function request<T>(url: string, init: RequestInit): Promise<T> {
  let response: Response
  try {
    response = await fetch(url, init)
  } catch {
    throw new SageBrainApiError(
      'Could not reach Sage Brain. Check your connection and try again.',
    )
  }
  if (!response.ok) {
    const detail = await response
      .json()
      .then((body: { error?: string }) => body.error)
      .catch(() => undefined)
    throw new SageBrainApiError(
      getErrorMessage(response.status, detail),
      response.status,
    )
  }
  return (await response.json()) as T
}

/**
 * Submits a Sage Brain job and polls it until it completes.
 *
 * @param onPoll called with the job after every poll, so callers can show progress
 * @returns the completed job
 * @throws SageBrainApiError when a request fails, the job ends in error, or it runs past {@link JOB_TIMEOUT_MS}
 */
export async function runSageBrainJob<T extends SageBrainJob>(
  path: SageBrainJobPath,
  body: object,
  accessToken: string,
  onPoll?: (job: T) => void,
): Promise<T> {
  const url = `${import.meta.env.VITE_SAGEBRAIN_API_URL}${path}`
  const headers = { Authorization: `Bearer ${accessToken}` }
  const { job_id } = await request<SageBrainJob>(url, {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })

  const deadline = Date.now() + JOB_TIMEOUT_MS
  while (Date.now() < deadline) {
    await delay(POLL_INTERVAL_MS)
    const job = await request<T>(`${url}/${job_id}`, { headers })
    onPoll?.(job)
    if (job.status === 'complete') {
      return job
    }
    if (job.status === 'error') {
      throw new SageBrainApiError(
        job.error ?? 'Sage Brain could not complete this request.',
      )
    }
  }
  throw new SageBrainApiError(
    `Sage Brain did not finish within ${JOB_TIMEOUT_MS / 60000} minutes. Try again later.`,
  )
}

export type QueryJob = SageBrainJob & {
  /** The SPARQL JSON result, as a string, once the job is complete */
  results?: string
}

/** A SPARQL SELECT result, with each row's values by variable name */
export type SparqlTable = {
  columns: string[]
  /** A variable left unbound in a row has no entry */
  rows: Record<string, string>[]
}

type SparqlResultsJson = {
  head: { vars: string[] }
  results: { bindings: Record<string, { value: string }>[] }
}

/** Runs a read-only SPARQL query and returns its result as a table */
export async function runSparqlQuery(
  query: string,
  accessToken: string,
): Promise<SparqlTable> {
  const job = await runSageBrainJob<QueryJob>('/query', { query }, accessToken)
  if (!job.results) {
    throw new SageBrainApiError('Sage Brain finished without a result.')
  }
  const { head, results } = JSON.parse(job.results) as SparqlResultsJson
  return {
    columns: head.vars,
    rows: results.bindings.map(binding =>
      Object.fromEntries(
        Object.entries(binding).map(([column, { value }]) => [column, value]),
      ),
    ),
  }
}
