import '@testing-library/jest-dom/vitest'
import { screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getExplorePath } from '@/config/routeConstants'
import { renderWithContext } from '@/testutils/renderWithContext'
import { EXAMPLE_INDIVIDUAL_IRI } from '@/useCases/queries'
import ExplorePage from './ExplorePage'

// Reactodia measures and draws on a canvas, which jsdom doesn't have
vi.mock('@/components/explore/GraphExplorer', () => ({
  default: ({ rootIri }: { rootIri?: string }) => (
    <div>{rootIri ? `Explorer from ${rootIri}` : 'Map of the graph'}</div>
  ),
}))

beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true }))
afterEach(() => vi.useRealTimers())

describe('ExplorePage', () => {
  it('asks a signed-out user to sign in', () => {
    renderWithContext(<ExplorePage />, {
      url: getExplorePath(),
      synapseContext: { isAuthenticated: false },
    })

    expect(screen.getByText('Sign In')).toBeVisible()
    expect(screen.queryByText('Map of the graph')).not.toBeInTheDocument()
  })

  it('starts from the whole graph, and can start from the example patient', async () => {
    const { user } = renderWithContext(<ExplorePage />, {
      url: getExplorePath(),
    })
    expect(await screen.findByText('Map of the graph')).toBeVisible()

    await user.click(screen.getByRole('link', { name: /Start from patient/ }))

    expect(
      await screen.findByText(`Explorer from ${EXAMPLE_INDIVIDUAL_IRI}`),
    ).toBeVisible()
  })

  it('starts from the entity in the URL, and can go back to the whole graph', async () => {
    const { user } = renderWithContext(<ExplorePage />, {
      url: getExplorePath('urn:entity:1'),
    })
    expect(await screen.findByText('Explorer from urn:entity:1')).toBeVisible()

    await user.click(screen.getByRole('link', { name: 'See the whole graph' }))

    expect(await screen.findByText('Map of the graph')).toBeVisible()
  })

  it('shows the whole graph when the entity in the URL is not an IRI', async () => {
    renderWithContext(<ExplorePage />, { url: getExplorePath('JH-2-002') })

    expect(await screen.findByText('Map of the graph')).toBeVisible()
  })
})
