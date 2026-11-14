import {
  MOCK_DIRECT_LOGIN_CLIENT_ID,
  MOCK_LOGIN_ISSUER,
} from '@/mocks/msw/handlers/identityBrokerHandlers'
import { answerLoginFrames } from '@/testutils/IdentityBrokerTestUtils'
import { LoginTokens } from './IdentityBrokerLogin'
import {
  answerLoginTokenHandoffRequest,
  clearHandedOffLoginTokens,
  LOGIN_TOKEN_HANDOFF_MESSAGE_TYPES,
  LOGIN_TOKEN_HANDOFF_PATH,
  LOGIN_TOKEN_HANDOFF_STORAGE_KEY_PREFIX,
  requestHandedOffLoginTokens,
  serveLoginTokenHandoff,
  storeLoginTokensForHandoff,
  takeAllHandedOffLoginTokens,
} from './LoginTokenHandoff'
import { sha256Base64Url } from './pkce'

const client = {
  issuer: MOCK_LOGIN_ISSUER,
  clientId: MOCK_DIRECT_LOGIN_CLIENT_ID,
}
const storageKey = `${LOGIN_TOKEN_HANDOFF_STORAGE_KEY_PREFIX}${client.issuer}|${client.clientId}`
const SYNAPSE_TOKEN = 'synapse-access-token'
const WEB_CLIENT_ORIGIN = 'http://web.test'
const hubUrl = `${window.location.origin}${LOGIN_TOKEN_HANDOFF_PATH}`

function freshTokens(overrides: Partial<LoginTokens> = {}): LoginTokens {
  return {
    accessToken: 'broker-access-token',
    refreshToken: 'broker-refresh-token',
    idToken: 'id-token-for-synapse',
    expiresAt: Date.now() + 600_000,
    refreshExpiresAt: Date.now() + 36_000_000,
    clientId: MOCK_DIRECT_LOGIN_CLIENT_ID,
    ...overrides,
  }
}

async function getRequest(synapseAccessToken = SYNAPSE_TOKEN) {
  return {
    type: LOGIN_TOKEN_HANDOFF_MESSAGE_TYPES.GET,
    requestId: 'r1',
    ...client,
    synapseSession: await sha256Base64Url(synapseAccessToken),
  }
}

describe('LoginTokenHandoff', () => {
  let frames: ReturnType<typeof answerLoginFrames> | undefined

  beforeEach(() => {
    localStorage.clear()
  })

  afterEach(() => {
    frames?.restore()
    frames = undefined
  })

  describe('on the sign-in site', () => {
    it('keeps the tokens without the ID token, bound to a digest of the Synapse session, never the token itself', async () => {
      await storeLoginTokensForHandoff(client, freshTokens(), SYNAPSE_TOKEN)

      const stored = localStorage.getItem(storageKey)!
      expect(stored).not.toContain(SYNAPSE_TOKEN)
      expect(stored).not.toContain('id-token-for-synapse')
      expect(JSON.parse(stored)).toMatchObject({
        tokens: { accessToken: 'broker-access-token' },
        synapseSession: await sha256Base64Url(SYNAPSE_TOKEN),
      })
    })

    it('gives up everything it kept at sign-out', async () => {
      await storeLoginTokensForHandoff(client, freshTokens(), SYNAPSE_TOKEN)

      expect(takeAllHandedOffLoginTokens()).toEqual([
        {
          ...client,
          tokens: expect.objectContaining({
            accessToken: 'broker-access-token',
          }),
        },
      ])
      expect(localStorage.getItem(storageKey)).toBeNull()
      expect(takeAllHandedOffLoginTokens()).toEqual([])
    })
  })

  describe('the hub', () => {
    it('answers with the tokens of the Synapse session the asking page holds', async () => {
      await storeLoginTokensForHandoff(client, freshTokens(), SYNAPSE_TOKEN)

      expect(answerLoginTokenHandoffRequest(await getRequest())).toEqual({
        type: LOGIN_TOKEN_HANDOFF_MESSAGE_TYPES.TOKENS,
        requestId: 'r1',
        tokens: expect.objectContaining({
          accessToken: 'broker-access-token',
          refreshToken: 'broker-refresh-token',
        }),
      })
    })

    it('answers another Synapse session with nothing, and drops the tokens', async () => {
      await storeLoginTokensForHandoff(client, freshTokens(), SYNAPSE_TOKEN)

      expect(
        answerLoginTokenHandoffRequest(await getRequest('another-session')),
      ).toMatchObject({ tokens: null })
      expect(localStorage.getItem(storageKey)).toBeNull()
    })

    it('drops tokens that can neither be used nor refreshed', async () => {
      await storeLoginTokensForHandoff(
        client,
        freshTokens({
          expiresAt: Date.now() - 1,
          refreshExpiresAt: Date.now() - 1,
        }),
        SYNAPSE_TOKEN,
      )

      expect(answerLoginTokenHandoffRequest(await getRequest())).toMatchObject({
        tokens: null,
      })
      expect(localStorage.getItem(storageKey)).toBeNull()
    })

    it('clears everything on request, and ignores messages that are not requests', async () => {
      await storeLoginTokensForHandoff(client, freshTokens(), SYNAPSE_TOKEN)

      expect(
        answerLoginTokenHandoffRequest({ type: 'something else' }),
      ).toBeUndefined()
      expect(answerLoginTokenHandoffRequest('hello')).toBeUndefined()
      expect(
        answerLoginTokenHandoffRequest({
          type: LOGIN_TOKEN_HANDOFF_MESSAGE_TYPES.CLEAR,
          requestId: 'r2',
        }),
      ).toEqual({
        type: LOGIN_TOKEN_HANDOFF_MESSAGE_TYPES.CLEARED,
        requestId: 'r2',
      })
      expect(localStorage.getItem(storageKey)).toBeNull()
    })

    it('answers only the framing page, and only from an allowed origin', async () => {
      await storeLoginTokensForHandoff(client, freshTokens(), SYNAPSE_TOKEN)
      // In jsdom the page is its own parent, so the hub's posts to its parent arrive here.
      const post = vi.spyOn(window, 'postMessage').mockImplementation(() => {})
      const stop = serveLoginTokenHandoff([WEB_CLIENT_ORIGIN])
      expect(post).toHaveBeenCalledWith(
        { type: LOGIN_TOKEN_HANDOFF_MESSAGE_TYPES.READY },
        WEB_CLIENT_ORIGIN,
      )
      const request = await getRequest()

      window.dispatchEvent(
        new MessageEvent('message', {
          data: request,
          origin: 'http://elsewhere.test',
          source: window,
        }),
      )
      window.dispatchEvent(
        new MessageEvent('message', {
          data: request,
          origin: WEB_CLIENT_ORIGIN,
        }),
      )
      expect(post).toHaveBeenCalledTimes(1)

      window.dispatchEvent(
        new MessageEvent('message', {
          data: request,
          origin: WEB_CLIENT_ORIGIN,
          source: window,
        }),
      )
      expect(post).toHaveBeenLastCalledWith(
        expect.objectContaining({
          type: LOGIN_TOKEN_HANDOFF_MESSAGE_TYPES.TOKENS,
          tokens: expect.objectContaining({
            accessToken: 'broker-access-token',
          }),
        }),
        WEB_CLIENT_ORIGIN,
      )
      stop()
      post.mockRestore()
    })
  })

  describe('in the web client', () => {
    it('gets the tokens through a hidden frame of the hub, and removes the frame', async () => {
      await storeLoginTokensForHandoff(client, freshTokens(), SYNAPSE_TOKEN)
      frames = answerLoginFrames({})

      const tokens = await requestHandedOffLoginTokens(
        hubUrl,
        client,
        SYNAPSE_TOKEN,
      )

      expect(tokens?.accessToken).toBe('broker-access-token')
      expect(frames.frames).toHaveLength(1)
      expect(frames.frames[0].src).toBe(hubUrl)
      expect(frames.frames[0].isConnected).toBe(false)
    })

    it('gets nothing for another Synapse session', async () => {
      await storeLoginTokensForHandoff(client, freshTokens(), SYNAPSE_TOKEN)
      frames = answerLoginFrames({})

      await expect(
        requestHandedOffLoginTokens(hubUrl, client, 'another-session'),
      ).resolves.toBeNull()
    })

    it('gives up on a sign-in site that has no hub', async () => {
      frames = answerLoginFrames({ handoffHub: false })

      await expect(
        requestHandedOffLoginTokens(hubUrl, client, SYNAPSE_TOKEN, 50),
      ).resolves.toBeNull()
      expect(frames.frames[0].isConnected).toBe(false)
    })

    it("has the hub drop its tokens at Synapse's sign-out", async () => {
      await storeLoginTokensForHandoff(client, freshTokens(), SYNAPSE_TOKEN)
      frames = answerLoginFrames({})

      await expect(clearHandedOffLoginTokens(hubUrl)).resolves.toBe(true)
      expect(localStorage.getItem(storageKey)).toBeNull()
    })
  })
})
