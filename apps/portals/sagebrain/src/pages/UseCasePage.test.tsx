import '@testing-library/jest-dom/vitest'
import { screen, within } from '@testing-library/react'
import { Route, Routes } from 'react-router'
import { NOT_FOUND_TITLE } from 'synapse-react-client/components/error/ErrorPage'
import type { SynapseContextType } from 'synapse-react-client/utils/context/SynapseContext'
import { describe, expect, it } from 'vitest'
import { getAskPath, getUseCasePath } from '@/config/routeConstants'
import { renderWithContext } from '@/testutils/renderWithContext'
import { USE_CASES } from '@/useCases/useCases'
import UseCasePage from './UseCasePage'

function renderUseCasePage(
  url: string,
  synapseContext: Partial<SynapseContextType> = {},
) {
  return renderWithContext(
    <Routes>
      <Route path={getUseCasePath(':slug')} element={<UseCasePage />} />
    </Routes>,
    { url, synapseContext },
  )
}

describe('UseCasePage', () => {
  it.each(USE_CASES)('shows the examples for $slug', useCase => {
    renderUseCasePage(getUseCasePath(useCase.slug))

    expect(
      screen.getByRole('heading', { name: useCase.title }),
    ).toBeInTheDocument()
    for (const example of useCase.examples) {
      expect(
        screen.getByRole('region', { name: example.question }),
      ).toBeInTheDocument()
    }
    expect(
      screen.getByRole('link', { name: 'Ask your own question' }),
    ).toHaveAttribute('href', getAskPath(useCase.askPrompt))
  })

  it.each(
    USE_CASES.map((useCase, index) => ({
      slug: useCase.slug,
      neighbours: [USE_CASES[index - 1], USE_CASES[index + 1]].filter(
        neighbour => neighbour !== undefined,
      ),
    })),
  )(
    'links $slug to the use cases before and after it',
    ({ slug, neighbours }) => {
      renderUseCasePage(getUseCasePath(slug))

      const tour = screen.getByRole('navigation', { name: 'Query examples' })
      const links = within(tour).queryAllByRole('link')
      expect(
        links.map(link => [link.textContent, link.getAttribute('href')]),
      ).toEqual(
        neighbours.map(neighbour => [
          neighbour.title,
          getUseCasePath(neighbour.slug),
        ]),
      )
    },
  )

  it('asks a signed-out user to sign in instead of showing the examples', () => {
    const useCase = USE_CASES[0]
    renderUseCasePage(getUseCasePath(useCase.slug), { isAuthenticated: false })

    expect(screen.getByText(/to view this resource/)).toBeInTheDocument()
    expect(
      screen.queryByRole('region', { name: useCase.examples[0].question }),
    ).not.toBeInTheDocument()
  })

  it('shows the not-found page for an unknown use case', () => {
    renderUseCasePage(getUseCasePath('NotAUseCase'))

    expect(screen.getByText(NOT_FOUND_TITLE)).toBeInTheDocument()
  })
})
