import { http, HttpResponse } from 'msw'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  JOB_TIMEOUT_MS,
  POLL_INTERVAL_MS,
  SAGE_BRAIN_TEAM_URL,
  runSageBrainJob,
  runSparqlQuery,
  type SageBrainJob,
  type SparqlTable,
} from './sageBrainApi'
import { getQueryJobHandlers, QUERY_URL } from '@/mocks/sageBrainHandlers'
import { server } from '@/mocks/server'

const JOB_ID = 'job-123'
const ACCESS_TOKEN = 'test-access-token'

// Fake timers skip the poll delay; MSW still answers each request asynchronously
beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true }))
afterEach(() => vi.useRealTimers())

async function settle<T>(promise: Promise<T>): Promise<T> {
  let isSettled = false
  promise.then(
    () => (isSettled = true),
    () => (isSettled = true),
  )
  while (!isSettled) {
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS)
  }
  return promise
}

function submitReturns(response: Response) {
  server.use(http.post(QUERY_URL, () => response))
}

function pollReturns(...jobs: SageBrainJob[]) {
  let poll = 0
  server.use(
    http.get(`${QUERY_URL}/${JOB_ID}`, () =>
      HttpResponse.json(jobs[Math.min(poll++, jobs.length - 1)]),
    ),
  )
}

describe('runSageBrainJob', () => {
  it('submits the job, polls until it completes and returns it', async () => {
    let submitted: { authorization: string | null; body: unknown } | undefined
    server.use(
      http.post(QUERY_URL, async ({ request }) => {
        submitted = {
          authorization: request.headers.get('Authorization'),
          body: await request.json(),
        }
        return HttpResponse.json(
          { job_id: JOB_ID, status: 'pending' },
          { status: 202 },
        )
      }),
    )
    const running = { job_id: JOB_ID, status: 'running' } as const
    const complete = {
      job_id: JOB_ID,
      status: 'complete',
      results: '{}',
    } as const
    pollReturns(running, complete)
    const onPoll = vi.fn()

    const job = await settle(
      runSageBrainJob(
        '/query',
        { query: 'SELECT * WHERE {}' },
        ACCESS_TOKEN,
        onPoll,
      ),
    )

    expect(submitted).toEqual({
      authorization: `Bearer ${ACCESS_TOKEN}`,
      body: { query: 'SELECT * WHERE {}' },
    })
    expect(onPoll.mock.calls).toEqual([[running], [complete]])
    expect(job).toEqual(complete)
  })

  it('throws the job error when the job fails', async () => {
    submitReturns(HttpResponse.json({ job_id: JOB_ID, status: 'pending' }))
    pollReturns({ job_id: JOB_ID, status: 'error', error: 'Malformed query' })

    await expect(
      settle(runSageBrainJob('/query', {}, ACCESS_TOKEN)),
    ).rejects.toThrow('Malformed query')
  })

  it.each([
    [401, SAGE_BRAIN_TEAM_URL],
    [403, SAGE_BRAIN_TEAM_URL],
    [429, 'Sage Brain is busy'],
    [502, 'Sage Brain is unavailable'],
  ])('explains an HTTP %i response', async (status, message) => {
    submitReturns(HttpResponse.json({}, { status }))

    await expect(
      runSageBrainJob('/query', {}, ACCESS_TOKEN),
    ).rejects.toMatchObject({
      status,
      message: expect.stringContaining(message),
    })
  })

  it("shows the API's reason for other client errors", async () => {
    submitReturns(
      HttpResponse.json({ error: 'query must not be empty' }, { status: 400 }),
    )

    await expect(runSageBrainJob('/query', {}, ACCESS_TOKEN)).rejects.toThrow(
      'query must not be empty',
    )
  })

  it('gives up when the job runs past the timeout', async () => {
    submitReturns(HttpResponse.json({ job_id: JOB_ID, status: 'pending' }))
    pollReturns({ job_id: JOB_ID, status: 'running' })

    await expect(
      settle(runSageBrainJob('/query', {}, ACCESS_TOKEN)),
    ).rejects.toThrow(`did not finish within ${JOB_TIMEOUT_MS / 60000} minutes`)
  })
})

describe('runSparqlQuery', () => {
  it('returns the result as columns and rows, leaving out unbound values', async () => {
    const table: SparqlTable = {
      columns: ['drug', 'stage'],
      rows: [{ drug: 'trametinib', stage: 'PHASE_2' }, { drug: 'selumetinib' }],
    }
    server.use(...getQueryJobHandlers(table))

    await expect(
      settle(runSparqlQuery('SELECT ?drug ?stage WHERE {}', ACCESS_TOKEN)),
    ).resolves.toEqual(table)
  })
})
