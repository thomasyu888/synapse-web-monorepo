import { http, HttpResponse, type JsonBodyType } from 'msw'

export function getAuthHandlers(backendOrigin: string) {
  return [
    http.get(`${backendOrigin}/auth/v1/authenticatedOn`, () => {
      return HttpResponse.json(
        { authenticatedOn: new Date().toISOString() },
        { status: 200 },
      )
    }),
    http.get(`${backendOrigin}/auth/v1/anonymousToken`, () => {
      return HttpResponse.json(
        { accessToken: 'mock-anonymous-token' },
        { status: 200 },
      )
    }),

    http.post(`${backendOrigin}/auth/v1/oauth2/introspect`, () => {
      return HttpResponse.json({ active: true }, { status: 200 })
    }),

    getUnbindOAuthProviderIdentityHandler(backendOrigin),
  ]
}

export function getUnbindOAuthProviderIdentityHandler(backendOrigin: string) {
  return http.delete(`${backendOrigin}/auth/v1/oauth2/identity`, () => {
    return new HttpResponse(null, { status: 200 })
  })
}

/**
 * `POST /auth/v1/oauth2/session/idToken`, Synapse's session for the login service's ID token. Answers with `respond`'s
 * status and body; by default a session.
 */
export function getIdTokenSessionHandler(
  backendOrigin: string,
  respond: (body: { provider: string; idToken: string }) => {
    status: number
    body: JsonBodyType
  } = () => ({
    status: 200,
    body: {
      accessToken: 'synapse-access-token',
      acceptsTermsOfUse: true,
      authenticationReceipt: 'receipt',
    },
  }),
) {
  return http.post(
    `${backendOrigin}/auth/v1/oauth2/session/idToken`,
    async ({ request }) => {
      const { status, body } = respond(
        (await request.json()) as { provider: string; idToken: string },
      )
      return HttpResponse.json(body, { status })
    },
  )
}
