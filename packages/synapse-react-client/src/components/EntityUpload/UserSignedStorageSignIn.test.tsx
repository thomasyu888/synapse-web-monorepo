import {
  getIdentityBrokerHandlers,
  MOCK_LOGIN_ACCESS_TOKEN,
  mockIdentityBrokerConfig,
  mockUserSignedS3UploadDestination,
} from '@/mocks/msw/handlers/identityBrokerHandlers'
import { server } from '@/mocks/msw/server'
import {
  answerSilentSignIns,
  loginServiceAnswer,
} from '@/testutils/IdentityBrokerTestUtils'
import { createWrapper } from '@/testutils/TestingLibraryUtils'
import { clearIdentityBrokerConfigCache } from '@/utils/identityBroker/IdentityBrokerClient'
import { IDENTITY_BROKER_TOKENS_STORAGE_KEY_PREFIX } from '@/utils/identityBroker/IdentityBrokerLogin'
import { UploadDestination } from '@sage-bionetworks/synapse-client'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { UserSignedStorageSignIn } from './UserSignedStorageSignIn'

const SIGN_IN_BUTTON = { name: 'Sign in to the login service' }

function renderPanel() {
  return render(
    <UserSignedStorageSignIn
      // The generated client's UploadDestination union does not list this type yet.
      uploadDestination={
        mockUserSignedS3UploadDestination as unknown as UploadDestination
      }
    />,
    { wrapper: createWrapper() },
  )
}

describe('UserSignedStorageSignIn', () => {
  let frames: ReturnType<typeof answerSilentSignIns> | undefined

  beforeEach(() => {
    sessionStorage.clear()
    clearIdentityBrokerConfigCache()
    vi.mocked(window.open).mockReset()
    server.use(
      ...getIdentityBrokerHandlers(),
      http.post(mockIdentityBrokerConfig.tokenEndpoint, () =>
        HttpResponse.json({ access_token: 'from-session', expires_in: 300 }),
      ),
    )
  })

  afterEach(() => {
    frames?.restore()
    frames = undefined
  })

  it('shows nothing when the user has a session at the login service', async () => {
    frames = answerSilentSignIns(r => loginServiceAnswer(r, { code: 'silent' }))

    renderPanel()

    await waitFor(() =>
      expect(
        sessionStorage.getItem(
          `${IDENTITY_BROKER_TOKENS_STORAGE_KEY_PREFIX}${mockIdentityBrokerConfig.issuer}|${mockIdentityBrokerConfig.webClientId}`,
        ),
      ).toContain('from-session'),
    )
    expect(screen.queryByRole('button', SIGN_IN_BUTTON)).toBeNull()
    expect(window.open).not.toHaveBeenCalled()
  })

  it('shows nothing, and asks nothing, when this tab holds a fresh token', async () => {
    sessionStorage.setItem(
      `${IDENTITY_BROKER_TOKENS_STORAGE_KEY_PREFIX}${mockIdentityBrokerConfig.issuer}|${mockIdentityBrokerConfig.webClientId}`,
      JSON.stringify({
        accessToken: MOCK_LOGIN_ACCESS_TOKEN,
        expiresAt: Date.now() + 600_000,
      }),
    )
    frames = answerSilentSignIns(r => loginServiceAnswer(r, { code: 'silent' }))

    const { container } = renderPanel()

    await waitFor(() => expect(container).toBeEmptyDOMElement())
    expect(frames.frames).toHaveLength(0)
  })

  it('offers a sign-in only when the login service has no session, which opens the popup at once', async () => {
    frames = answerSilentSignIns(r =>
      loginServiceAnswer(r, { error: 'login_required' }),
    )
    let href = 'about:blank'
    vi.mocked(window.open).mockReturnValue({
      closed: false,
      close: vi.fn(),
      location: {
        get href() {
          return href
        },
        set href(value: string) {
          href = loginServiceAnswer(new URL(value), { code: 'popup' })
        },
      },
    } as unknown as Window)

    renderPanel()
    await userEvent.click(await screen.findByRole('button', SIGN_IN_BUTTON))

    await screen.findByText('You are signed in to the login service.')
    expect(window.open).toHaveBeenCalledTimes(1)
    // The click does not ask silently again first.
    expect(frames.frames).toHaveLength(1)
  })
})
