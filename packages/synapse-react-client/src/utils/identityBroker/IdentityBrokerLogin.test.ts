import {
  getIdentityBrokerHandlers,
  MOCK_BROKER_URL,
  mockIdentityBrokerConfig,
} from '@/mocks/msw/handlers/identityBrokerHandlers'
import { server } from '@/mocks/msw/server'
import { http, HttpResponse } from 'msw'
import { clearIdentityBrokerConfigCache } from './IdentityBrokerClient'
import {
  completeLoginFromCallbackUrl,
  createAuthorizationRequest,
  getLoginAccessToken,
  getStoredLoginTokens,
  IDENTITY_BROKER_PENDING_LOGIN_STORAGE_KEY_PREFIX,
  IDENTITY_BROKER_TOKENS_STORAGE_KEY_PREFIX,
  LoginRedirectInProgressError,
  LoginServiceError,
  LoginTokens,
  signInWithPopup,
} from './IdentityBrokerLogin'
import { computeCodeChallenge } from './pkce'

const config = mockIdentityBrokerConfig
const REDIRECT_URI = 'http://app.test/robots.txt'
const tokensKey = `${IDENTITY_BROKER_TOKENS_STORAGE_KEY_PREFIX}${config.issuer}|${config.webClientId}`

function storeTokens(tokens: LoginTokens) {
  sessionStorage.setItem(tokensKey, JSON.stringify(tokens))
}

function tokenEndpointHandler(
  onRequest: (params: URLSearchParams) => void = () => {},
  response: Record<string, unknown> = {},
) {
  return http.post(config.tokenEndpoint, async ({ request }) => {
    onRequest(new URLSearchParams(await request.text()))
    return HttpResponse.json({
      access_token: 'new-access-token',
      expires_in: 300,
      refresh_token: 'new-refresh-token',
      refresh_expires_in: 1800,
      token_type: 'Bearer',
      ...response,
    })
  })
}

describe('IdentityBrokerLogin', () => {
  beforeEach(() => {
    sessionStorage.clear()
    clearIdentityBrokerConfigCache()
    server.use(...getIdentityBrokerHandlers())
    vi.mocked(window.open).mockReset()
  })

  it('builds an S256 authorization request for the broker web client', async () => {
    const { url, state } = await createAuthorizationRequest(
      config,
      REDIRECT_URI,
    )
    const authUrl = new URL(url)
    expect(`${authUrl.origin}${authUrl.pathname}`).toBe(
      config.authorizationEndpoint,
    )
    expect(authUrl.searchParams.get('response_type')).toBe('code')
    expect(authUrl.searchParams.get('client_id')).toBe('identity-broker-web')
    expect(authUrl.searchParams.get('redirect_uri')).toBe(REDIRECT_URI)
    expect(authUrl.searchParams.get('state')).toBe(state)
    expect(authUrl.searchParams.get('code_challenge_method')).toBe('S256')

    const pending = JSON.parse(
      sessionStorage.getItem(
        `${IDENTITY_BROKER_PENDING_LOGIN_STORAGE_KEY_PREFIX}${state}`,
      )!,
    ) as { codeVerifier: string }
    expect(authUrl.searchParams.get('code_challenge')).toBe(
      await computeCodeChallenge(pending.codeVerifier),
    )
    // The verifier itself never leaves the browser in the authorization request.
    expect(url).not.toContain(pending.codeVerifier)
  })

  it('exchanges the code with the verifier, stores the tokens, and accepts a state only once', async () => {
    let params: URLSearchParams | undefined
    server.use(tokenEndpointHandler(p => (params = p)))
    const { state } = await createAuthorizationRequest(config, REDIRECT_URI)
    const callback = new URL(`${REDIRECT_URI}?code=the-code&state=${state}`)

    const { tokens } = await completeLoginFromCallbackUrl(callback)

    expect(params!.get('grant_type')).toBe('authorization_code')
    expect(params!.get('code')).toBe('the-code')
    expect(params!.get('redirect_uri')).toBe(REDIRECT_URI)
    expect(params!.get('client_id')).toBe('identity-broker-web')
    expect(params!.get('code_verifier')).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(tokens.accessToken).toBe('new-access-token')
    expect(getStoredLoginTokens(config)?.refreshToken).toBe('new-refresh-token')

    await expect(completeLoginFromCallbackUrl(callback)).rejects.toMatchObject({
      code: 'INVALID_STATE',
    })
  })

  it('refuses a callback whose state this tab did not send', async () => {
    await expect(
      completeLoginFromCallbackUrl(
        new URL(`${REDIRECT_URI}?code=c&state=forged`),
      ),
    ).rejects.toBeInstanceOf(LoginServiceError)
  })

  it("reports the login service's refusal", async () => {
    const { state } = await createAuthorizationRequest(config, REDIRECT_URI)
    await expect(
      completeLoginFromCallbackUrl(
        new URL(
          `${REDIRECT_URI}?error=access_denied&error_description=No&state=${state}`,
        ),
      ),
    ).rejects.toMatchObject({ code: 'access_denied', message: 'No' })
  })

  it('returns a fresh stored token without calling the login service', async () => {
    const onToken = vi.fn()
    server.use(tokenEndpointHandler(onToken))
    storeTokens({ accessToken: 'stored', expiresAt: Date.now() + 600_000 })

    await expect(getLoginAccessToken(MOCK_BROKER_URL)).resolves.toBe('stored')
    expect(onToken).not.toHaveBeenCalled()
  })

  it('refreshes an expired token', async () => {
    let params: URLSearchParams | undefined
    server.use(tokenEndpointHandler(p => (params = p)))
    storeTokens({
      accessToken: 'old',
      refreshToken: 'old-refresh',
      expiresAt: Date.now() - 1000,
    })

    await expect(getLoginAccessToken(MOCK_BROKER_URL)).resolves.toBe(
      'new-access-token',
    )
    expect(params!.get('grant_type')).toBe('refresh_token')
    expect(params!.get('refresh_token')).toBe('old-refresh')
  })

  it('asks for a sign-in when not interactive and nothing is stored', async () => {
    await expect(
      getLoginAccessToken(MOCK_BROKER_URL, { interactive: false }),
    ).rejects.toMatchObject({ code: 'LOGIN_REQUIRED' })
  })

  it('falls back to a redirect when the popup is blocked', async () => {
    vi.mocked(window.open).mockReturnValue(null)
    await expect(getLoginAccessToken(MOCK_BROKER_URL)).rejects.toBeInstanceOf(
      LoginRedirectInProgressError,
    )
    expect(window.location.assign).toHaveBeenCalledWith(
      expect.stringContaining(config.authorizationEndpoint),
    )
  })

  it('signs in with a popup that returns to the app with a code', async () => {
    server.use(tokenEndpointHandler())
    let href = 'about:blank'
    const popup = {
      closed: false,
      close: vi.fn(),
      location: {
        get href() {
          return href
        },
        set href(value: string) {
          // The login service answers at once, as it does when a session exists.
          const state = new URL(value).searchParams.get('state')
          href = `${REDIRECT_URI}?code=popup-code&state=${state}`
        },
      },
    }
    vi.mocked(window.open).mockReturnValue(popup as unknown as Window)

    const tokens = await signInWithPopup(config, REDIRECT_URI)

    expect(tokens?.accessToken).toBe('new-access-token')
    expect(popup.close).toHaveBeenCalled()
  })

  it('reports a popup the user closed', async () => {
    vi.mocked(window.open).mockReturnValue({
      closed: true,
      close: vi.fn(),
      location: { href: 'about:blank' },
    } as unknown as Window)
    await expect(signInWithPopup(config, REDIRECT_URI)).rejects.toMatchObject({
      code: 'POPUP_CLOSED',
    })
  })
})
