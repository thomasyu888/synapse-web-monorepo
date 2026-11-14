import {
  getIdentityBrokerHandlers,
  MOCK_BROKER_URL,
  mockBrokerCredentials,
  mockIdentityBrokerConfig,
} from '@/mocks/msw/handlers/identityBrokerHandlers'
import { server } from '@/mocks/msw/server'
import { http, HttpResponse } from 'msw'
import {
  clearIdentityBrokerConfigCache,
  getIdentityBrokerConfig,
  IdentityBrokerError,
  requestBrokerCredentials,
} from './IdentityBrokerClient'

const request = { entityId: 'syn123', permission: 'read_only' } as const

async function expectBrokerError(promise: Promise<unknown>) {
  const error = await promise.then(
    () => {
      throw new Error('expected the broker call to fail')
    },
    (e: unknown) => e,
  )
  expect(error).toBeInstanceOf(IdentityBrokerError)
  return error as IdentityBrokerError
}

describe('IdentityBrokerClient', () => {
  beforeEach(() => {
    clearIdentityBrokerConfigCache()
    server.use(...getIdentityBrokerHandlers())
  })

  it('gets the config once per broker, ignoring a trailing slash', async () => {
    const onConfig = vi.fn()
    server.use(
      http.get(`${MOCK_BROKER_URL}/config`, () => {
        onConfig()
        return HttpResponse.json(mockIdentityBrokerConfig)
      }),
    )
    await expect(getIdentityBrokerConfig(MOCK_BROKER_URL)).resolves.toEqual(
      mockIdentityBrokerConfig,
    )
    await getIdentityBrokerConfig(`${MOCK_BROKER_URL}/`)
    expect(onConfig).toHaveBeenCalledTimes(1)
  })

  it('does not cache a failed config lookup', async () => {
    server.use(
      http.get(
        `${MOCK_BROKER_URL}/config`,
        () => new HttpResponse(null, { status: 503 }),
        { once: true },
      ),
    )
    const error = await expectBrokerError(
      getIdentityBrokerConfig(MOCK_BROKER_URL),
    )
    expect(error.status).toBe(503)
    await expect(getIdentityBrokerConfig(MOCK_BROKER_URL)).resolves.toEqual(
      mockIdentityBrokerConfig,
    )
  })

  it('sends both tokens and the request, and returns the credentials', async () => {
    let seen: { headers: Headers; body: unknown } | undefined
    server.use(
      http.post(`${MOCK_BROKER_URL}/credentials`, async ({ request }) => {
        seen = { headers: request.headers, body: await request.json() }
        return HttpResponse.json(mockBrokerCredentials('read_only'))
      }),
    )
    await expect(
      requestBrokerCredentials(
        MOCK_BROKER_URL,
        'login-token',
        'synapse-token',
        request,
      ),
    ).resolves.toEqual(mockBrokerCredentials('read_only'))
    expect(seen!.headers.get('Authorization')).toBe('Bearer login-token')
    expect(seen!.headers.get('X-Synapse-Authorization')).toBe(
      'Bearer synapse-token',
    )
    expect(seen!.body).toEqual(request)
  })

  it.each([
    [403, 'NOT_LINKED', 'not linked to a Synapse account'],
    [403, 'SYNAPSE_USER_MISMATCH', 'as different people'],
    [403, 'PERMISSION_DENIED', 'does not allow you'],
    [400, 'NOT_USER_SIGNED_STORAGE', 'not in storage that you sign'],
  ])(
    'turns a %d %s into an IdentityBrokerError with a readable message',
    async (status, code, messagePart) => {
      server.use(
        http.post(`${MOCK_BROKER_URL}/credentials`, () =>
          HttpResponse.json({ code, reason: `reason for ${code}` }, { status }),
        ),
      )
      const error = await expectBrokerError(
        requestBrokerCredentials(MOCK_BROKER_URL, 'l', 's', request),
      )
      expect(error.status).toBe(status)
      expect(error.code).toBe(code)
      expect(error.reason).toBe(`reason for ${code}`)
      expect(error.message).toContain(messagePart)
    },
  )

  it('uses the reason of an unknown code as the message', async () => {
    server.use(
      http.post(`${MOCK_BROKER_URL}/credentials`, () =>
        HttpResponse.json(
          { code: 'SOMETHING_NEW', reason: 'The broker says no' },
          { status: 403 },
        ),
      ),
    )
    const error = await expectBrokerError(
      requestBrokerCredentials(MOCK_BROKER_URL, 'l', 's', request),
    )
    expect(error.message).toBe('The broker says no')
  })

  it('handles a 401 without a JSON body', async () => {
    server.use(
      http.post(
        `${MOCK_BROKER_URL}/credentials`,
        () => new HttpResponse('Unauthorized', { status: 401 }),
      ),
    )
    const error = await expectBrokerError(
      requestBrokerCredentials(MOCK_BROKER_URL, 'l', 's', request),
    )
    expect(error.status).toBe(401)
    expect(error.code).toBeUndefined()
    expect(error.message).toContain('401')
  })

  it('reports a broker it cannot reach', async () => {
    server.use(
      http.post(`${MOCK_BROKER_URL}/credentials`, () => HttpResponse.error()),
    )
    const error = await expectBrokerError(
      requestBrokerCredentials(MOCK_BROKER_URL, 'l', 's', request),
    )
    expect(error.status).toBe(0)
    expect(error.code).toBe('NETWORK_ERROR')
  })
})
