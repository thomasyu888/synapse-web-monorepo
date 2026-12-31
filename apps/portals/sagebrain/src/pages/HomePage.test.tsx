import '@testing-library/jest-dom/vitest'
import { act, screen, within } from '@testing-library/react'
import type { UserEvent } from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SAGE_BRAIN_TEAM_URL, type SparqlTable } from '@/api/sageBrainApi'
import { getUseCasePath } from '@/config/routeConstants'
import { ENTITY_KINDS, KNOWN_SOURCE_NAMES } from '@/home/homeData'
import {
  DATA_SOURCES_TABLE,
  PORTAL_INVENTORY_TABLE,
  SHARED_ASSAYS_TABLE,
} from '@/mocks/homeFixtures'
import { getQueryJobHandlers, QUERY_URL } from '@/mocks/sageBrainHandlers'
import { server } from '@/mocks/server'
import {
  findAfterPolls,
  renderWithContext,
} from '@/testutils/renderWithContext'
import {
  DATA_SOURCES_QUERY,
  PORTAL_INVENTORY_QUERY,
  SHARED_ASSAYS_QUERY,
} from '@/useCases/queries'
import { USE_CASES } from '@/useCases/useCases'
import HomePage from './HomePage'

// Plotly needs a real browser; the charts' numbers are checked through their table views
vi.mock('synapse-react-client/components/Plot/Plot', () => ({
  default: () => null,
}))
vi.mock('@sage-bionetworks/synapse-portal-framework/components/Header', () => ({
  default: () => null,
}))

const TABLES_BY_QUERY: Record<string, SparqlTable> = {
  [DATA_SOURCES_QUERY]: DATA_SOURCES_TABLE,
  [PORTAL_INVENTORY_QUERY]: PORTAL_INVENTORY_TABLE,
  [SHARED_ASSAYS_QUERY]: SHARED_ASSAYS_TABLE,
}

const LOADING_MESSAGE = /^Counting /

beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true }))
afterEach(() => vi.useRealTimers())

/** Opens the table view of the chart in `sectionName`, and returns each row's cells */
async function readTableView(
  user: UserEvent,
  sectionName: string,
): Promise<string[][]> {
  const section = await findAfterPolls(() =>
    screen.getByRole('region', { name: sectionName }),
  )
  await user.click(
    await findAfterPolls(() =>
      within(section).getByRole('button', { name: 'Show the numbers' }),
    ),
  )
  return within(within(section).getByRole('table'))
    .getAllByRole('row')
    .map(row =>
      within(row)
        .queryAllByRole('cell')
        .map(cell => cell.textContent),
    )
}

describe('HomePage', () => {
  it('shows each source, what each portal contributes, and the cohort sizes', async () => {
    server.use(...getQueryJobHandlers(query => TABLES_BY_QUERY[query]))
    const { user } = renderWithContext(<HomePage />)

    expect(await findAfterPolls(() => screen.getByText('27.4M'))).toBeVisible()
    expect(screen.getByText('NF Data Portal')).toBeVisible()
    expect(screen.getByText('facts · released 2026-09-28')).toBeVisible()

    expect(
      await readTableView(user, 'What each portal contributes'),
    ).toContainEqual(['Samples', '8,501', '0', '0'])
    expect(
      await readTableView(user, 'Cohort sizes across the ALS and NF portals'),
    ).toContainEqual(['RNA-seq', '1,284', '424'])
    expect(screen.queryByText(LOADING_MESSAGE)).toBeNull()
  })

  it('says what is being counted, and for how long, while the queries run', async () => {
    server.use(
      http.post(QUERY_URL, () =>
        HttpResponse.json({ job_id: '1', status: 'pending' }, { status: 202 }),
      ),
      http.get(`${QUERY_URL}/:jobId`, () =>
        HttpResponse.json({ job_id: '1', status: 'running' }),
      ),
    )
    renderWithContext(<HomePage />)

    expect(
      screen.getAllByRole('status').map(status => status.textContent),
    ).toEqual([
      'Counting the facts in each source…',
      "Counting each portal's datasets, studies, publications, individuals and samples…",
      'Counting the people behind each assay the ALS and NF portals share…',
    ])
    // The names known before the counts arrive are already shown
    for (const name of [...KNOWN_SOURCE_NAMES, ...ENTITY_KINDS]) {
      expect(screen.getByText(name)).toBeVisible()
    }

    expect(screen.getAllByText('0s')).toHaveLength(3)
    await act(() => vi.advanceTimersByTimeAsync(12_000))
    expect(screen.getAllByText(/^1[23]s$/)).toHaveLength(3)
  })

  it('asks a signed-out visitor to sign in, and runs no queries', () => {
    const onQuery = vi.fn()
    server.use(http.post(QUERY_URL, onQuery))
    renderWithContext(<HomePage />, {
      synapseContext: { isAuthenticated: false },
    })

    expect(screen.getByText(/to view this resource/)).toBeInTheDocument()
    expect(screen.queryByText('What each portal contributes')).toBeNull()
    expect(screen.queryByText(LOADING_MESSAGE)).toBeNull()
    expect(onQuery).not.toHaveBeenCalled()
  })

  it('explains an error from Sage Brain', async () => {
    server.use(
      http.post(QUERY_URL, () => HttpResponse.json({}, { status: 403 })),
    )
    renderWithContext(<HomePage />)

    // Each of the three queries shows the error
    expect(
      await screen.findAllByText(SAGE_BRAIN_TEAM_URL, { exact: false }),
    ).toHaveLength(3)
    expect(screen.queryByText(LOADING_MESSAGE)).toBeNull()
  })

  it('links to every query example', () => {
    renderWithContext(<HomePage />, {
      synapseContext: { isAuthenticated: false },
    })

    for (const useCase of USE_CASES) {
      expect(screen.getByRole('link', { name: useCase.title })).toHaveAttribute(
        'href',
        getUseCasePath(useCase.slug),
      )
    }
  })
})
