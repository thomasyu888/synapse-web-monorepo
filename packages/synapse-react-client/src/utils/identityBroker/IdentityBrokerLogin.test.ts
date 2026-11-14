import {
  getIdentityBrokerHandlers,
  getLoginServiceDirectLoginHandlers,
  MOCK_BROKER_URL,
  MOCK_DIRECT_LOGIN_CLIENT_ID,
  MOCK_LOGIN_ISSUER,
  mockIdentityBrokerConfig,
} from '@/mocks/msw/handlers/identityBrokerHandlers'
import { server } from '@/mocks/msw/server'
import {
  answerLoginFrames,
  answerSilentSignIns,
  loginServiceAnswer,
} from '@/testutils/IdentityBrokerTestUtils'
import { http, HttpResponse } from 'msw'
import { clearIdentityBrokerConfigCache } from './IdentityBrokerClient'
import {
  completeLoginFromCallbackUrl,
  createAuthorizationRequest,
  getLoginAccessToken,
  getStoredLoginTokens,
  IDENTITY_BROKER_PENDING_LOGIN_STORAGE_KEY_PREFIX,
  IDENTITY_BROKER_TOKENS_STORAGE_KEY_PREFIX,
  isInteractionRequired,
  LoginRedirectInProgressError,
  LoginServiceError,
  LoginTokens,
  rememberStoredLoginTokens,
  signInSilently,
  signInWithPopup,
  signOutOfLoginServices,
} from './IdentityBrokerLogin'
import {
  LOGIN_TOKEN_HANDOFF_PATH,
  LOGIN_TOKEN_HANDOFF_STORAGE_KEY_PREFIX,
  storeLoginTokensForHandoff,
} from './LoginTokenHandoff'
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

const MOCK_END_SESSION_ENDPOINT = `${MOCK_LOGIN_ISSUER}/protocol/openid-connect/logout`

function popupAnsweredAtOnce() {
  let href = 'about:blank'
  return {
    closed: false,
    close: vi.fn(),
    location: {
      get href() {
        return href
      },
      set href(value: string) {
        // The login service answers at once, as it does when a session exists.
        href = loginServiceAnswer(new URL(value), { code: 'popup-code' })
      },
    },
  }
}

describe('IdentityBrokerLogin', () => {
  let frames: ReturnType<typeof answerSilentSignIns> | undefined

  beforeEach(() => {
    sessionStorage.clear()
    clearIdentityBrokerConfigCache()
    server.use(...getIdentityBrokerHandlers())
    vi.mocked(window.open).mockReset()
  })

  afterEach(() => {
    frames?.restore()
    frames = undefined
  })

  function noSessionAtTheLoginService() {
    frames = answerSilentSignIns(request =>
      loginServiceAnswer(request, { error: 'login_required' }),
    )
  }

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

  it('asks for a sign-in when not interactive and the login service has no session', async () => {
    noSessionAtTheLoginService()
    await expect(
      getLoginAccessToken(MOCK_BROKER_URL, { interactive: false }),
    ).rejects.toMatchObject({ code: 'LOGIN_REQUIRED' })
  })

  it('falls back to a redirect when the popup is blocked', async () => {
    noSessionAtTheLoginService()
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
    const popup = popupAnsweredAtOnce()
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

  describe('silent sign-in', () => {
    it('asks with prompt=none in a hidden frame, exchanges the code, and removes the frame', async () => {
      let params: URLSearchParams | undefined
      server.use(tokenEndpointHandler(p => (params = p)))
      let request: URL | undefined
      frames = answerSilentSignIns(r => {
        request = r
        return loginServiceAnswer(r, { code: 'silent-code' })
      })

      const tokens = await signInSilently(config, { redirectUri: REDIRECT_URI })

      expect(request!.searchParams.get('prompt')).toBe('none')
      expect(request!.searchParams.get('client_id')).toBe('identity-broker-web')
      expect(request!.searchParams.get('redirect_uri')).toBe(REDIRECT_URI)
      expect(request!.searchParams.get('code_challenge_method')).toBe('S256')
      const [frame] = frames.frames
      expect(frame.getAttribute('aria-hidden')).toBe('true')
      expect(frame.isConnected).toBe(false)
      expect(params!.get('code')).toBe('silent-code')
      expect(params!.get('code_verifier')).toMatch(/^[A-Za-z0-9_-]{43}$/)
      expect(tokens.accessToken).toBe('new-access-token')
      expect(getStoredLoginTokens(config)?.accessToken).toBe('new-access-token')
    })

    it('gets the token from the login-service session without showing anything', async () => {
      server.use(tokenEndpointHandler())
      frames = answerSilentSignIns(r =>
        loginServiceAnswer(r, { code: 'silent-code' }),
      )

      await expect(getLoginAccessToken(MOCK_BROKER_URL)).resolves.toBe(
        'new-access-token',
      )
      expect(window.open).not.toHaveBeenCalled()
      expect(window.location.assign).not.toHaveBeenCalled()
    })

    it('shows the login service in a popup only when the user has no session there', async () => {
      server.use(tokenEndpointHandler())
      noSessionAtTheLoginService()
      vi.mocked(window.open).mockReturnValue(
        popupAnsweredAtOnce() as unknown as Window,
      )

      await expect(getLoginAccessToken(MOCK_BROKER_URL)).resolves.toBe(
        'new-access-token',
      )
      expect(frames!.frames).toHaveLength(1)
      expect(window.open).toHaveBeenCalledTimes(1)
    })

    it('skips the silent sign-in when asked to', async () => {
      server.use(tokenEndpointHandler())
      noSessionAtTheLoginService()
      vi.mocked(window.open).mockReturnValue(
        popupAnsweredAtOnce() as unknown as Window,
      )

      await getLoginAccessToken(MOCK_BROKER_URL, { silent: false })

      expect(frames!.frames).toHaveLength(0)
      expect(window.open).toHaveBeenCalledTimes(1)
    })

    it.each(['login_required', 'interaction_required', 'consent_required'])(
      'treats %s as needing the user',
      async error => {
        frames = answerSilentSignIns(r => loginServiceAnswer(r, { error }))
        const failure = await signInSilently(config, {
          redirectUri: REDIRECT_URI,
        }).catch((e: unknown) => e)
        expect(failure).toMatchObject({ code: error })
        expect(isInteractionRequired(failure)).toBe(true)
      },
    )

    it('passes on other refusals rather than showing the login service', async () => {
      frames = answerSilentSignIns(r =>
        loginServiceAnswer(r, { error: 'unauthorized_client' }),
      )

      await expect(getLoginAccessToken(MOCK_BROKER_URL)).rejects.toMatchObject({
        code: 'unauthorized_client',
      })
      expect(window.open).not.toHaveBeenCalled()
    })

    it('gives up after its timeout, which counts as needing the user, and forgets the request', async () => {
      // No answer: jsdom leaves the frame on about:blank.
      const failure = await signInSilently(config, {
        redirectUri: REDIRECT_URI,
        timeoutMs: 50,
      }).catch((e: unknown) => e)

      expect(failure).toMatchObject({ code: 'SILENT_TIMEOUT' })
      expect(isInteractionRequired(failure)).toBe(true)
      expect(document.querySelector('iframe')).toBeNull()
      const pending = Object.keys(sessionStorage).filter(key =>
        key.startsWith(IDENTITY_BROKER_PENDING_LOGIN_STORAGE_KEY_PREFIX),
      )
      expect(pending).toEqual([])
    })

    it('shares one frame between concurrent sign-ins', async () => {
      server.use(tokenEndpointHandler())
      frames = answerSilentSignIns(r =>
        loginServiceAnswer(r, { code: 'silent-code' }),
      )

      await Promise.all([
        signInSilently(config, { redirectUri: REDIRECT_URI }),
        signInSilently(config, { redirectUri: REDIRECT_URI }),
      ])

      expect(frames.frames).toHaveLength(1)
    })
  })

  describe('signing out of the login service', () => {
    let logouts: URLSearchParams[]

    beforeEach(async () => {
      server.use(
        http.get(`${MOCK_LOGIN_ISSUER}/.well-known/openid-configuration`, () =>
          HttpResponse.json({
            issuer: MOCK_LOGIN_ISSUER,
            end_session_endpoint: MOCK_END_SESSION_ENDPOINT,
          }),
        ),
        http.post(MOCK_END_SESSION_ENDPOINT, async ({ request }) => {
          logouts.push(new URLSearchParams(await request.text()))
          return new HttpResponse(null, { status: 204 })
        }),
      )
      logouts = []
      // Earlier tests leave tokens this module remembers.
      await signOutOfLoginServices()
      logouts = []
    })

    it('ends the session with the refresh token, and forgets the tokens', async () => {
      storeTokens({
        accessToken: 'a',
        refreshToken: 'the-refresh-token',
        expiresAt: Date.now() + 600_000,
      })

      await signOutOfLoginServices()

      expect(logouts).toHaveLength(1)
      expect(logouts[0].get('client_id')).toBe('identity-broker-web')
      expect(logouts[0].get('refresh_token')).toBe('the-refresh-token')
      expect(sessionStorage.getItem(tokensKey)).toBeNull()
      await signOutOfLoginServices()
      expect(logouts).toHaveLength(1)
    })

    it('still ends the session after sessionStorage was cleared, as the Synapse web client does first', async () => {
      storeTokens({
        accessToken: 'a',
        refreshToken: 'the-refresh-token',
        expiresAt: Date.now() + 600_000,
      })
      rememberStoredLoginTokens()
      sessionStorage.clear()

      await signOutOfLoginServices()

      expect(logouts.map(l => l.get('refresh_token'))).toEqual([
        'the-refresh-token',
      ])
    })

    it('calls nothing when this tab never signed in to a login service', async () => {
      await signOutOfLoginServices()
      expect(logouts).toEqual([])
    })

    it('carries on when the login service fails', async () => {
      server.use(
        http.post(MOCK_END_SESSION_ENDPOINT, () => HttpResponse.error()),
      )
      storeTokens({
        accessToken: 'a',
        refreshToken: 'r',
        expiresAt: Date.now() + 600_000,
      })
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})

      await expect(signOutOfLoginServices()).resolves.toBeUndefined()
      expect(sessionStorage.getItem(tokensKey)).toBeNull()
      warn.mockRestore()
    })
  })

  describe("a password sign-in on Synapse's sign-in site", () => {
    const SYNAPSE_TOKEN = 'synapse-access-token'
    const handoffKey = `${LOGIN_TOKEN_HANDOFF_STORAGE_KEY_PREFIX}${config.issuer}|${MOCK_DIRECT_LOGIN_CLIENT_ID}`
    let logouts: URLSearchParams[]
    let tokenRequests: URLSearchParams[]

    // What the sign-in site keeps for the web client after a password sign-in to the Synapse session SYNAPSE_TOKEN.
    function signedInOnTheSignInSite(overrides: Partial<LoginTokens> = {}) {
      return storeLoginTokensForHandoff(
        { issuer: config.issuer, clientId: MOCK_DIRECT_LOGIN_CLIENT_ID },
        {
          accessToken: 'handed-over-access-token',
          refreshToken: 'handed-over-refresh-token',
          expiresAt: Date.now() + 600_000,
          clientId: MOCK_DIRECT_LOGIN_CLIENT_ID,
          ...overrides,
        },
        SYNAPSE_TOKEN,
      )
    }

    function hubFrames() {
      return frames!.frames.filter(
        f => new URL(f.src).pathname === LOGIN_TOKEN_HANDOFF_PATH,
      )
    }

    beforeEach(async () => {
      server.use(
        ...getLoginServiceDirectLoginHandlers({
          onTokenRequest: p => tokenRequests.push(p),
        }),
        http.get(`${MOCK_LOGIN_ISSUER}/.well-known/openid-configuration`, () =>
          HttpResponse.json({
            end_session_endpoint: MOCK_END_SESSION_ENDPOINT,
          }),
        ),
        http.post(MOCK_END_SESSION_ENDPOINT, async ({ request }) => {
          logouts.push(new URLSearchParams(await request.text()))
          return new HttpResponse(null, { status: 204 })
        }),
      )
      localStorage.clear()
      logouts = []
      tokenRequests = []
      // Earlier tests leave tokens and hubs this module remembers.
      const reset = answerLoginFrames({})
      await signOutOfLoginServices()
      reset.restore()
      logouts = []
    })

    it('takes over the tokens kept for this Synapse session, with no silent sign-in and no popup', async () => {
      await signedInOnTheSignInSite()
      frames = answerLoginFrames({
        silent: () => {
          throw new Error('no silent sign-in expected')
        },
      })

      await expect(
        getLoginAccessToken(MOCK_BROKER_URL, {
          synapseAccessToken: SYNAPSE_TOKEN,
        }),
      ).resolves.toBe('handed-over-access-token')

      expect(hubFrames()).toHaveLength(1)
      expect(frames.frames).toHaveLength(1)
      expect(window.open).not.toHaveBeenCalled()
      expect(getStoredLoginTokens(config)).toMatchObject({
        refreshToken: 'handed-over-refresh-token',
        clientId: MOCK_DIRECT_LOGIN_CLIENT_ID,
      })
    })

    it('refreshes handed-over tokens as the client they were issued to', async () => {
      await signedInOnTheSignInSite({ expiresAt: Date.now() - 1 })
      frames = answerLoginFrames({})

      await expect(
        getLoginAccessToken(MOCK_BROKER_URL, {
          synapseAccessToken: SYNAPSE_TOKEN,
        }),
      ).resolves.toBe('refresh_token-access-token')

      expect(tokenRequests).toHaveLength(1)
      expect(tokenRequests[0].get('grant_type')).toBe('refresh_token')
      expect(tokenRequests[0].get('client_id')).toBe(
        MOCK_DIRECT_LOGIN_CLIENT_ID,
      )
      expect(tokenRequests[0].get('refresh_token')).toBe(
        'handed-over-refresh-token',
      )
    })

    it('signs in silently, as before, when the sign-in site kept nothing for this session', async () => {
      await signedInOnTheSignInSite()
      server.use(tokenEndpointHandler())
      frames = answerLoginFrames({
        silent: request => loginServiceAnswer(request, { code: 'silent-code' }),
      })

      await expect(
        getLoginAccessToken(MOCK_BROKER_URL, {
          synapseAccessToken: 'another-synapse-session',
        }),
      ).resolves.toBe('new-access-token')

      expect(hubFrames()).toHaveLength(1)
      expect(frames.frames).toHaveLength(2)
      // Tokens of another session are of no use to anyone.
      expect(localStorage.getItem(handoffKey)).toBeNull()
    })

    it('does not ask the sign-in site without the Synapse token', async () => {
      await signedInOnTheSignInSite()
      server.use(tokenEndpointHandler())
      frames = answerLoginFrames({
        silent: request => loginServiceAnswer(request, { code: 'silent-code' }),
      })

      await getLoginAccessToken(MOCK_BROKER_URL)

      expect(hubFrames()).toHaveLength(0)
    })

    it("ends a handed-over session once, as its client, and has the sign-in site's hub drop its copy", async () => {
      await signedInOnTheSignInSite()
      frames = answerLoginFrames({})
      await getLoginAccessToken(MOCK_BROKER_URL, {
        synapseAccessToken: SYNAPSE_TOKEN,
      })
      // The web client clears sessionStorage before it signs out.
      sessionStorage.clear()

      await signOutOfLoginServices()

      expect(logouts).toHaveLength(1)
      expect(logouts[0].get('client_id')).toBe(MOCK_DIRECT_LOGIN_CLIENT_ID)
      expect(logouts[0].get('refresh_token')).toBe('handed-over-refresh-token')
      expect(hubFrames()).toHaveLength(2)
      expect(localStorage.getItem(handoffKey)).toBeNull()
    })

    it('on the sign-in site, ends the session of the tokens it kept, and forgets them', async () => {
      await signedInOnTheSignInSite()
      frames = answerLoginFrames({})

      await signOutOfLoginServices()

      expect(logouts.map(l => l.get('client_id'))).toEqual([
        MOCK_DIRECT_LOGIN_CLIENT_ID,
      ])
      expect(localStorage.getItem(handoffKey)).toBeNull()
      expect(hubFrames()).toHaveLength(0)
    })
  })
})
