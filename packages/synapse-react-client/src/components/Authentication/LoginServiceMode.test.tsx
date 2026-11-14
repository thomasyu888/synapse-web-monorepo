import { getIdTokenSessionHandler } from '@/mocks/msw/handlers/authHandlers'
import {
  getLoginServiceDirectLoginHandlers,
  MOCK_BROKER_URL,
  MOCK_DIRECT_LOGIN_CLIENT_ID,
  MOCK_LOGIN_ISSUER,
  MOCK_LOGIN_SERVICE_USER,
} from '@/mocks/msw/handlers/identityBrokerHandlers'
import { server } from '@/mocks/msw/server'
import SynapseClient from '@/synapse-client'
import { createWrapper } from '@/testutils/TestingLibraryUtils'
import { realmWith } from '@/testutils/IdentityBrokerTestUtils'
import {
  BackendDestinationEnum,
  getEndpoint,
} from '@/utils/functions/getEndpoint'
import { clearIdentityBrokerConfigCache } from '@/utils/identityBroker/IdentityBrokerClient'
import {
  INCORRECT_USERNAME_OR_PASSWORD_MESSAGE,
  noSynapseAccountMessage,
  readIdTokenClaims,
  verificationLinkSentMessage,
} from '@/utils/identityBroker/LoginServiceSignIn'
import { LOGIN_TOKEN_HANDOFF_STORAGE_KEY_PREFIX } from '@/utils/identityBroker/LoginTokenHandoff'
import { sha256Base64Url } from '@/utils/identityBroker/pkce'
import { OAUTH2_PROVIDERS } from '@/utils/SynapseConstants'
import { OAuthIdentityProviderProviderEnum } from '@sage-bionetworks/synapse-client'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import StandaloneLoginForm from './StandaloneLoginForm'

const BACKEND = getEndpoint(BackendDestinationEnum.REPO_ENDPOINT)
const SYNAPSE_ACCESS_TOKEN = 'synapse-access-token'
const LOGIN_SERVICE_REALM = realmWith(
  OAuthIdentityProviderProviderEnum.SAGE_BIONETWORKS,
)
const AUTHORIZATION_URL = `${MOCK_LOGIN_ISSUER}/protocol/openid-connect/auth?client_id=synapse-sandbox&state=from-synapse`
const handoffKey = `${LOGIN_TOKEN_HANDOFF_STORAGE_KEY_PREFIX}${MOCK_LOGIN_ISSUER}|${MOCK_DIRECT_LOGIN_CLIENT_ID}`

/*
 * jsdom does not navigate to other documents, so the page's location is replaced by one whose href records where
 * the page was sent.
 */
function recordNavigation() {
  const original = window.location
  const assigned: string[] = []
  // @ts-expect-error - replaced at once by a copy that records href
  delete window.location
  // @ts-expect-error - TS 5.8.3 broke reassigning `window.location`
  window.location = Object.defineProperties(
    {},
    {
      ...Object.getOwnPropertyDescriptors(original),
      href: {
        configurable: true,
        get: () => original.href,
        set: (href: string) => assigned.push(href),
      },
    },
  ) as Location
  return {
    assigned,
    restore: () => {
      // @ts-expect-error - TS 5.8.3 broke reassigning `window.location`
      window.location = original
    },
  }
}

function renderLoginForm(
  props: Partial<Parameters<typeof StandaloneLoginForm>[0]> = {},
) {
  const sessionCallback = vi.fn()
  render(
    <StandaloneLoginForm
      sessionCallback={sessionCallback}
      realm={LOGIN_SERVICE_REALM}
      {...props}
    />,
    { wrapper: createWrapper() },
  )
  return { sessionCallback }
}

async function signInWithEmail(
  username = MOCK_LOGIN_SERVICE_USER.username,
  password = MOCK_LOGIN_SERVICE_USER.password,
) {
  await userEvent.click(
    await screen.findByRole('button', { name: 'Sign in with your email' }),
  )
  await userEvent.type(
    screen.getByLabelText('Username or Email Address', { exact: false }),
    username,
  )
  await userEvent.type(
    screen.getByLabelText('Password', { exact: false }),
    password,
  )
  await userEvent.click(screen.getByRole('button', { name: 'Sign in' }))
}

describe('Sign-in in login-service mode', () => {
  let tokenRequests: URLSearchParams[]
  let idTokenSessions: { provider: string; idToken: string }[]
  let login2Calls: number

  beforeEach(() => {
    window.SRC_LOGIN_SERVICE_CONFIG = { identityBrokerUrl: MOCK_BROKER_URL }
    clearIdentityBrokerConfigCache()
    localStorage.clear()
    tokenRequests = []
    idTokenSessions = []
    login2Calls = 0
    server.use(
      ...getLoginServiceDirectLoginHandlers({
        onTokenRequest: p => tokenRequests.push(p),
      }),
      http.post(`${BACKEND}/auth/v1/login2`, () => {
        login2Calls++
        return HttpResponse.json({ reason: 'not expected' }, { status: 500 })
      }),
    )
  })

  afterEach(() => {
    delete window.SRC_LOGIN_SERVICE_CONFIG
  })

  function synapseAnswers(
    answer: Parameters<typeof getIdTokenSessionHandler>[1],
  ) {
    server.use(
      getIdTokenSessionHandler(BACKEND, body => {
        idTokenSessions.push(body)
        return answer!(body)
      }),
    )
  }

  describe('the page', () => {
    it("shows Synapse's usual sign-in methods, not the login service's single button", () => {
      renderLoginForm()

      for (const name of [
        'Sign in with Google',
        'Sign in with ORCiD',
        'Sign in with your email',
      ]) {
        expect(screen.getByRole('button', { name })).toBeInTheDocument()
      }
      expect(
        screen.queryByRole('button', {
          name: /Sage Bionetworks/,
        }),
      ).not.toBeInTheDocument()
      // RAS shows only where Synapse shows it (showRASLogin)
      expect(
        screen.queryByRole('button', {
          name: 'Sign in with Researcher Auth Service',
        }),
      ).not.toBeInTheDocument()
    })

    it('keeps the single button for a realm whose sign-in is the login service, when the page has no login-service settings', () => {
      delete window.SRC_LOGIN_SERVICE_CONFIG
      renderLoginForm()

      expect(
        screen.getByRole('button', {
          name: 'Sign in with Sage Bionetworks (Realm)',
        }),
      ).toBeInTheDocument()
      expect(
        screen.queryByRole('button', { name: 'Sign in with Google' }),
      ).not.toBeInTheDocument()
    })
  })

  describe('Google, ORCID and NIH RAS', () => {
    let navigation: ReturnType<typeof recordNavigation>
    let authUrlRequests: { provider: string; redirectUrl: string }[]

    beforeEach(() => {
      navigation = recordNavigation()
      authUrlRequests = []
      server.use(
        http.post(`${BACKEND}/auth/v1/oauth2/authurl`, async ({ request }) => {
          authUrlRequests.push(
            (await request.json()) as { provider: string; redirectUrl: string },
          )
          return HttpResponse.json({ authorizationUrl: AUTHORIZATION_URL })
        }),
      )
    })

    afterEach(() => {
      navigation.restore()
    })

    it.each([
      ['Sign in with Google', 'google'],
      ['Sign in with ORCiD', 'orcid'],
      ['Sign in with Researcher Auth Service', 'ras'],
    ])(
      "%s starts Synapse's sign-in with the login service, which goes straight to %s",
      async (button, alias) => {
        renderLoginForm({ showRASLogin: true })

        await userEvent.click(screen.getByRole('button', { name: button }))

        await waitFor(() => expect(navigation.assigned).toHaveLength(1))
        expect(authUrlRequests).toEqual([
          expect.objectContaining({
            provider: OAUTH2_PROVIDERS.SAGE_BIONETWORKS,
            // The existing ?provider=SAGE_BIONETWORKS return, which useDetectSSOCode completes with session2
            redirectUrl: `${SynapseClient.getRootURL()}?provider=${OAUTH2_PROVIDERS.SAGE_BIONETWORKS}`,
          }),
        ])
        const sentTo = new URL(navigation.assigned[0])
        expect(sentTo.searchParams.get('kc_idp_hint')).toBe(alias)
        expect(sentTo.searchParams.get('state')).toBe('from-synapse')
      },
    )

    it("uses the configured hint parameter, as Cognito's identity_provider", async () => {
      window.SRC_LOGIN_SERVICE_CONFIG = {
        identityBrokerUrl: MOCK_BROKER_URL,
        idpHintParameter: 'identity_provider',
        idpHints: { [OAUTH2_PROVIDERS.GOOGLE]: 'Google' },
      }
      renderLoginForm()

      await userEvent.click(
        screen.getByRole('button', { name: 'Sign in with Google' }),
      )

      await waitFor(() => expect(navigation.assigned).toHaveLength(1))
      const sentTo = new URL(navigation.assigned[0])
      expect(sentTo.searchParams.get('identity_provider')).toBe('Google')
      expect(sentTo.searchParams.has('kc_idp_hint')).toBe(false)
    })
  })

  describe('"Sign in with your email"', () => {
    it("sends the password to the login service only, and Synapse only the login service's ID token", async () => {
      synapseAnswers(() => ({
        status: 200,
        body: {
          accessToken: SYNAPSE_ACCESS_TOKEN,
          acceptsTermsOfUse: true,
          authenticationReceipt: 'receipt',
        },
      }))
      const { sessionCallback } = renderLoginForm()

      await signInWithEmail()

      await waitFor(() => expect(sessionCallback).toHaveBeenCalled())
      expect(login2Calls).toBe(0)
      expect(tokenRequests).toHaveLength(1)
      expect(Object.fromEntries(tokenRequests[0])).toEqual({
        grant_type: 'password',
        client_id: MOCK_DIRECT_LOGIN_CLIENT_ID,
        username: MOCK_LOGIN_SERVICE_USER.username,
        password: MOCK_LOGIN_SERVICE_USER.password,
        scope: 'openid email',
      })
      expect(idTokenSessions).toHaveLength(1)
      expect(idTokenSessions[0].provider).toBe('SAGE_BIONETWORKS')
      expect(readIdTokenClaims(idTokenSessions[0].idToken).email).toBe(
        MOCK_LOGIN_SERVICE_USER.email,
      )
      expect(JSON.stringify(idTokenSessions[0])).not.toContain(
        MOCK_LOGIN_SERVICE_USER.password,
      )
      // Signed in to Synapse as after any sign-in
      expect(await SynapseClient.getAccessTokenFromCookie()).toBe(
        SYNAPSE_ACCESS_TOKEN,
      )
      // The broker's tokens wait for the web client, bound to this Synapse session
      expect(JSON.parse(localStorage.getItem(handoffKey)!)).toEqual({
        tokens: expect.objectContaining({
          accessToken: 'password-access-token',
          refreshToken: 'password-refresh-token',
          clientId: MOCK_DIRECT_LOGIN_CLIENT_ID,
        }),
        synapseSession: await sha256Base64Url(SYNAPSE_ACCESS_TOKEN),
      })
    })

    it("shows Synapse's message for a wrong password, and never asks Synapse", async () => {
      const { sessionCallback } = renderLoginForm()

      await signInWithEmail(MOCK_LOGIN_SERVICE_USER.username, 'wrong-password')

      expect(
        await screen.findByText(INCORRECT_USERNAME_OR_PASSWORD_MESSAGE),
      ).toBeInTheDocument()
      expect(idTokenSessions).toHaveLength(0)
      expect(login2Calls).toBe(0)
      expect(sessionCallback).not.toHaveBeenCalled()
    })

    it('asks a user whose email address is not verified yet to open the link the login service sent', async () => {
      server.use(
        ...getLoginServiceDirectLoginHandlers({ emailVerified: false }),
      )
      synapseAnswers(() => ({
        status: 403,
        body: {
          reason: 'EMAIL_NOT_VERIFIED: verify the email address first',
          errorCode: 'EMAIL_NOT_VERIFIED',
        },
      }))
      const { sessionCallback } = renderLoginForm()

      await signInWithEmail()

      expect(
        await screen.findByText(
          verificationLinkSentMessage(MOCK_LOGIN_SERVICE_USER.email),
        ),
      ).toBeInTheDocument()
      expect(
        screen.getByText(
          'We sent a verification link to alice@example.org. Open it, then sign in again.',
        ),
      ).toBeInTheDocument()
      expect(sessionCallback).not.toHaveBeenCalled()
      expect(localStorage.getItem(handoffKey)).toBeNull()
    })

    it('says so when no Synapse account matches the sign-in', async () => {
      synapseAnswers(() => ({
        status: 404,
        body: { reason: 'No user found' },
      }))
      const { sessionCallback } = renderLoginForm()

      await signInWithEmail()

      expect(
        await screen.findByText(
          noSynapseAccountMessage(MOCK_LOGIN_SERVICE_USER.email),
        ),
      ).toBeInTheDocument()
      expect(sessionCallback).not.toHaveBeenCalled()
      expect(localStorage.getItem(handoffKey)).toBeNull()
    })

    it("asks for Synapse's 2FA code as usual, and hands the broker's tokens over once it is in", async () => {
      synapseAnswers(() => ({
        status: 401,
        body: {
          concreteType:
            'org.sagebionetworks.repo.model.auth.TwoFactorAuthErrorResponse',
          reason: '2FA required',
          errorCode: 'TWO_FA_REQUIRED',
          userId: 123,
          twoFaToken: 'two-fa-token',
        },
      }))
      let twoFaRequest: Record<string, unknown> | undefined
      server.use(
        http.post(`${BACKEND}/auth/v1/2fa/token`, async ({ request }) => {
          twoFaRequest = (await request.json()) as Record<string, unknown>
          return HttpResponse.json({
            accessToken: SYNAPSE_ACCESS_TOKEN,
            acceptsTermsOfUse: true,
          })
        }),
      )
      const { sessionCallback } = renderLoginForm()

      await signInWithEmail()
      let otpInputs: HTMLElement[] = []
      await waitFor(() => {
        otpInputs = screen.getAllByRole('textbox')
        expect(otpInputs).toHaveLength(6)
      })
      expect(localStorage.getItem(handoffKey)).toBeNull()
      for (let i = 0; i < otpInputs.length; i++) {
        await userEvent.type(otpInputs[i], String(i + 1))
      }

      await waitFor(() => expect(sessionCallback).toHaveBeenCalled())
      expect(twoFaRequest).toMatchObject({
        userId: 123,
        twoFaToken: 'two-fa-token',
        otpCode: '123456',
      })
      expect(JSON.parse(localStorage.getItem(handoffKey)!)).toMatchObject({
        synapseSession: await sha256Base64Url(SYNAPSE_ACCESS_TOKEN),
      })
    })
  })
})
