import '@testing-library/jest-dom/vitest'
import { screen } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import type { SynapseContextType } from 'synapse-react-client/utils/context/SynapseContext'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type AskJob, SAGE_BRAIN_TEAM_URL } from '@/api/sageBrainApi'
import { EXAMPLE_QUESTIONS, NO_ANSWER_TEXT } from '@/components/AskSageBrain'
import { QUESTION_SEARCH_PARAM } from '@/config/routeConstants'
import { server } from '@/mocks/server'
import {
  findAfterPolls,
  renderWithContext,
} from '@/testutils/renderWithContext'
import AskPage from './AskPage'

const ASK_URL = `${import.meta.env.VITE_SAGEBRAIN_API_URL}/ask`
const JOB_ID = 'ask-job-1'
const QUESTION = 'Which assays are shared between the ALS and NF portals?'
const SPARQL = 'SELECT ?assay WHERE { ?s nf:assay ?assay }'

const RUNNING_JOB: AskJob = {
  job_id: JOB_ID,
  status: 'running',
  status_detail: 'Executing SPARQL query (step 1)...',
  steps: [{ type: 'tool_call', tool: 'query_neptune', sparql: SPARQL }],
}

const COMPLETE_JOB: AskJob = {
  job_id: JOB_ID,
  status: 'complete',
  answer: 'RNA-seq and whole genome sequencing are in both portals.',
  steps: [
    ...RUNNING_JOB.steps!,
    { type: 'tool_result', tool: 'query_neptune', preview: '"RNA-seq"' },
  ],
}

beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true }))
afterEach(() => vi.useRealTimers())

function askReturns(...jobs: AskJob[]) {
  const submittedQuestions: string[] = []
  let poll = 0
  server.use(
    http.post(ASK_URL, async ({ request }) => {
      const body = (await request.json()) as { question: string }
      submittedQuestions.push(body.question)
      return HttpResponse.json(
        { job_id: JOB_ID, status: 'pending' },
        { status: 202 },
      )
    }),
    http.get(`${ASK_URL}/${JOB_ID}`, () =>
      HttpResponse.json(jobs[Math.min(poll++, jobs.length - 1)]),
    ),
  )
  return submittedQuestions
}

function renderAskPage(
  url = '/Ask',
  synapseContext: Partial<SynapseContextType> = {},
) {
  return renderWithContext(<AskPage />, { url, synapseContext })
}

describe('AskPage', () => {
  it('asks a signed-out user to sign in', () => {
    renderAskPage('/Ask', { isAuthenticated: false })

    expect(screen.getByText(/to view this resource/)).toBeInTheDocument()
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
  })

  it('pre-fills the question from the URL', () => {
    renderAskPage(
      `/Ask?${QUESTION_SEARCH_PARAM}=${encodeURIComponent(QUESTION)}`,
    )

    expect(screen.getByRole('textbox')).toHaveValue(QUESTION)
  })

  it('fills in an example question when it is clicked', async () => {
    const { user } = renderAskPage()

    await user.click(screen.getByRole('button', { name: EXAMPLE_QUESTIONS[0] }))

    expect(screen.getByRole('textbox')).toHaveValue(EXAMPLE_QUESTIONS[0])
  })

  it("shows the agent's progress while it works", async () => {
    askReturns(RUNNING_JOB)
    const { user } = renderAskPage()

    await user.type(screen.getByRole('textbox'), QUESTION)
    await user.click(screen.getByRole('button', { name: 'Send message' }))

    expect(screen.getByText(QUESTION)).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: EXAMPLE_QUESTIONS[0] }),
    ).not.toBeInTheDocument()
    expect(
      await findAfterPolls(() =>
        screen.getByRole('button', { name: RUNNING_JOB.status_detail }),
      ),
    ).toBeInTheDocument()
  })

  it('shows the answer, with the SPARQL the agent ran in its trace', async () => {
    const submittedQuestions = askReturns(COMPLETE_JOB)
    const { user } = renderAskPage()

    await user.type(screen.getByRole('textbox'), `${QUESTION}{Enter}`)

    expect(
      await findAfterPolls(() => screen.getByText(COMPLETE_JOB.answer!)),
    ).toBeInTheDocument()
    expect(submittedQuestions).toEqual([QUESTION])
    await user.click(screen.getByRole('button', { name: 'Show Trace' }))
    expect(screen.getByText(SPARQL)).toBeVisible()
    expect(screen.getByText(COMPLETE_JOB.steps![1].preview!)).toBeVisible()
  })

  it('says so when the agent finishes without an answer', async () => {
    askReturns({ ...COMPLETE_JOB, answer: undefined })
    const { user } = renderAskPage()

    await user.type(screen.getByRole('textbox'), `${QUESTION}{Enter}`)

    expect(
      await findAfterPolls(() => screen.getByText(NO_ANSWER_TEXT)),
    ).toBeInTheDocument()
  })

  it('explains that Sage Brain is for team members when the API refuses the user', async () => {
    server.use(
      http.post(ASK_URL, () =>
        HttpResponse.json({ message: 'Forbidden' }, { status: 403 }),
      ),
    )
    const { user } = renderAskPage()

    await user.type(screen.getByRole('textbox'), `${QUESTION}{Enter}`)

    expect(
      await screen.findByText(SAGE_BRAIN_TEAM_URL, { exact: false }),
    ).toBeInTheDocument()
  })
})
