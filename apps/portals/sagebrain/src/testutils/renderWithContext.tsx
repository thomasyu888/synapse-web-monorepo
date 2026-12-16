import { act, render } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router'
import { MOCK_APPLICATION_SESSION_CONTEXT } from 'synapse-react-client/mocks/applicationSessionContext/MockApplicationSessionContext'
import { MOCK_CONTEXT_VALUE } from 'synapse-react-client/mocks/MockSynapseContext'
import FullContextProvider from 'synapse-react-client/utils/context/FullContextProvider'
import type { SynapseContextType } from 'synapse-react-client/utils/context/SynapseContext'
import { vi } from 'vitest'
import { POLL_INTERVAL_MS } from '@/api/sageBrainApi'

type RenderWithContextOptions = {
  url?: string
  synapseContext?: Partial<SynapseContextType>
}

/**
 * Renders `ui` for a signed-in user at `url`, with a fresh query cache.
 * Expects fake timers, so the returned `user` advances them.
 */
export function renderWithContext(
  ui: ReactNode,
  { url = '/', synapseContext = {} }: RenderWithContextOptions = {},
) {
  const user = userEvent.setup({
    advanceTimers: vi.advanceTimersByTime.bind(vi),
  })
  render(
    <FullContextProvider
      synapseContext={{ ...MOCK_CONTEXT_VALUE, ...synapseContext }}
      applicationSessionContext={MOCK_APPLICATION_SESSION_CONTEXT}
      queryClient={new QueryClient()}
    >
      <MemoryRouter initialEntries={[url]}>{ui}</MemoryRouter>
    </FullContextProvider>,
  )
  return { user }
}

/** Runs Sage Brain job polls until `find` finds its element */
export async function findAfterPolls(find: () => HTMLElement) {
  await vi.waitFor(async () => {
    await act(() => vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS))
    find()
  })
  return find()
}
