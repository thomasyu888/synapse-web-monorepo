import '@testing-library/jest-dom/vitest'
import { screen, within } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SAGE_BRAIN_TEAM_URL, type SparqlTable } from '@/api/sageBrainApi'
import { getQueryJobHandlers, QUERY_URL } from '@/mocks/sageBrainHandlers'
import { server } from '@/mocks/server'
import {
  findAfterPolls,
  renderWithContext,
} from '@/testutils/renderWithContext'
import { USE_CASES } from '@/useCases/useCases'
import { ExampleCard } from './ExampleCard'

const EXAMPLE = USE_CASES[0].examples[0]
const TABLE: SparqlTable = {
  columns: ['portal', 'triples'],
  rows: [
    { portal: 'nf', triples: '1200' },
    { portal: 'als', triples: '800' },
  ],
}

beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true }))
afterEach(() => vi.useRealTimers())

function renderExampleCard() {
  return renderWithContext(
    <ExampleCard example={EXAMPLE} accessToken="test-access-token" />,
  )
}

describe('ExampleCard', () => {
  it('shows the question and what its result shows', () => {
    renderExampleCard()

    const card = screen.getByRole('region', { name: EXAMPLE.question })
    expect(within(card).getByText(EXAMPLE.description)).toBeInTheDocument()
  })

  it('runs the query and shows its result', async () => {
    server.use(...getQueryJobHandlers(TABLE))
    const { user } = renderExampleCard()

    await user.click(screen.getByRole('button', { name: 'Run query' }))

    const table = await findAfterPolls(() => screen.getByRole('table'))
    const rows = within(table).getAllByRole('row')
    expect(within(rows[0]).getAllByRole('columnheader')).toHaveLength(2)
    expect(within(rows[1]).getByRole('cell', { name: 'nf' })).toBeVisible()
    expect(within(rows[2]).getByRole('cell', { name: '800' })).toBeVisible()
    expect(screen.getByRole('button', { name: 'Run again' })).toBeEnabled()
  })

  it('says when the query finds nothing', async () => {
    server.use(...getQueryJobHandlers({ columns: TABLE.columns, rows: [] }))
    const { user } = renderExampleCard()

    await user.click(screen.getByRole('button', { name: 'Run query' }))

    expect(
      await findAfterPolls(() =>
        screen.getByText('The query found no results.'),
      ),
    ).toBeVisible()
  })

  it('explains an error from Sage Brain', async () => {
    server.use(
      http.post(QUERY_URL, () => HttpResponse.json({}, { status: 403 })),
    )
    const { user } = renderExampleCard()

    await user.click(screen.getByRole('button', { name: 'Run query' }))

    expect(
      await screen.findByText(SAGE_BRAIN_TEAM_URL, { exact: false }),
    ).toBeVisible()
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
  })

  it('shows the SPARQL query when it is expanded', async () => {
    const { user } = renderExampleCard()
    const sparqlToggle = screen.getByRole('button', { name: 'SPARQL query' })
    expect(
      screen.queryByRole('region', { name: 'SPARQL query' }),
    ).not.toBeInTheDocument()

    await user.click(sparqlToggle)

    const sparql = await screen.findByRole('region', { name: 'SPARQL query' })
    expect(sparql).toHaveTextContent(
      EXAMPLE.query.replaceAll(/\s+/g, ' ').trim(),
    )
  })
})
