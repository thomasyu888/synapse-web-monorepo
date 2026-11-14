/**
 * Hands the login-service tokens of a password sign-in on Synapse's sign-in site to the Synapse web client, which is
 * another origin (accounts.synapse.org and www.synapse.org; ports 3000 and 8888 of one host in the sandbox).
 *
 * A password sign-in leaves no session at the login service for the web client's silent sign-in to find, so the sign-in
 * site keeps the tokens in its own localStorage. The web client asks for them through a hidden frame of the sign-in
 * site's hub page ({@link LOGIN_TOKEN_HANDOFF_PATH}), by `postMessage`. No server ever sees them: not Synapse's, nor the
 * web client's, as a cookie would be sent to. The hub answers only pages of the origins it allows, and only with tokens
 * of the Synapse session that the asking page holds, so tokens outlive neither a Synapse sign-out nor a change of user.
 *
 * This module is the hub page's whole program, so it imports nothing at run time but small helpers.
 */
import type { LoginTokens } from './IdentityBrokerLogin'
import { generateState, sha256Base64Url } from './pkce'

/** The sign-in site's hub page, which serves {@link serveLoginTokenHandoff} */
export const LOGIN_TOKEN_HANDOFF_PATH = '/identity-broker-handoff.html'
export const LOGIN_TOKEN_HANDOFF_STORAGE_KEY_PREFIX = 'identityBroker.handoff:'
/** How long the web client waits for the hub before it signs in another way */
export const LOGIN_TOKEN_HANDOFF_TIMEOUT_MS = 5_000

/** The login service and its client that issued the tokens */
export type LoginServiceClient = { issuer: string; clientId: string }

export type HandedOffLoginTokens = LoginServiceClient & { tokens: LoginTokens }

type StoredHandoff = {
  tokens: LoginTokens
  /** BASE64URL(SHA-256) of the Synapse access token of the sign-in that the tokens came with */
  synapseSession: string
}

/** The `type` of each message between the web client and the hub */
export const LOGIN_TOKEN_HANDOFF_MESSAGE_TYPES = {
  READY: 'identityBroker.handoff.ready',
  GET: 'identityBroker.handoff.get',
  TOKENS: 'identityBroker.handoff.tokens',
  CLEAR: 'identityBroker.handoff.clear',
  CLEARED: 'identityBroker.handoff.cleared',
} as const
const { READY, GET, TOKENS, CLEAR, CLEARED } = LOGIN_TOKEN_HANDOFF_MESSAGE_TYPES

type HubRequest =
  | ({
      type: typeof GET
      requestId: string
      synapseSession: string
    } & LoginServiceClient)
  | { type: typeof CLEAR; requestId: string }

// The request as the web client writes it; askHub adds its id. (Omit of each member, not of the union.)
type HubRequestBody = HubRequest extends infer R
  ? R extends unknown
    ? Omit<R, 'requestId'>
    : never
  : never

type HubReply =
  | { type: typeof READY }
  | { type: typeof TOKENS; requestId: string; tokens: LoginTokens | null }
  | { type: typeof CLEARED; requestId: string }

function storageKey(client: LoginServiceClient) {
  return `${LOGIN_TOKEN_HANDOFF_STORAGE_KEY_PREFIX}${client.issuer}|${client.clientId}`
}

function parseStorageKey(key: string): LoginServiceClient | undefined {
  const rest = key.slice(LOGIN_TOKEN_HANDOFF_STORAGE_KEY_PREFIX.length)
  const separator = rest.lastIndexOf('|')
  return separator < 0
    ? undefined
    : { issuer: rest.slice(0, separator), clientId: rest.slice(separator + 1) }
}

function readStoredHandoff(key: string): StoredHandoff | null {
  try {
    const value = localStorage.getItem(key)
    return value ? (JSON.parse(value) as StoredHandoff) : null
  } catch {
    return null
  }
}

function handoffStorageKeys(): string[] {
  const keys: string[] = []
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i)
      if (key?.startsWith(LOGIN_TOKEN_HANDOFF_STORAGE_KEY_PREFIX)) {
        keys.push(key)
      }
    }
  } catch {
    // Storage is unavailable, so there is nothing handed off.
  }
  return keys
}

function removeStoredHandoff(key: string) {
  try {
    localStorage.removeItem(key)
  } catch {
    // Storage is unavailable; nothing was kept.
  }
}

function isUsable(tokens: LoginTokens, now = Date.now()) {
  return (
    tokens.expiresAt > now ||
    (tokens.refreshToken != null &&
      (tokens.refreshExpiresAt == null || tokens.refreshExpiresAt > now))
  )
}

function synapseSessionOf(synapseAccessToken: string) {
  return sha256Base64Url(synapseAccessToken)
}

/**
 * On the sign-in site, after a password sign-in to Synapse through the login service: keeps the login-service tokens
 * for the web client, bound to the Synapse session they came with. They replace any kept before for that client.
 * The ID token stays out: it was Synapse's proof of the sign-in, and the web client does not need it.
 */
export async function storeLoginTokensForHandoff(
  client: LoginServiceClient,
  tokens: LoginTokens,
  synapseAccessToken: string,
): Promise<void> {
  const stored: StoredHandoff = {
    tokens: { ...tokens, idToken: undefined },
    synapseSession: await synapseSessionOf(synapseAccessToken),
  }
  try {
    localStorage.setItem(storageKey(client), JSON.stringify(stored))
  } catch (err) {
    console.warn(
      'Unable to keep the login-service tokens for the web client',
      err,
    )
  }
}

/**
 * Removes every handoff kept on this origin, as the sign-in site's sign-out does.
 * @returns what was kept, so that the caller can end those sessions at the login service
 */
export function takeAllHandedOffLoginTokens(): HandedOffLoginTokens[] {
  const taken: HandedOffLoginTokens[] = []
  for (const key of handoffStorageKeys()) {
    const stored = readStoredHandoff(key)
    const client = parseStorageKey(key)
    removeStoredHandoff(key)
    if (stored && client) {
      taken.push({ ...client, tokens: stored.tokens })
    }
  }
  return taken
}

function isHubRequest(data: unknown): data is HubRequest {
  if (!data || typeof data !== 'object') {
    return false
  }
  const { type, requestId } = data as Record<string, unknown>
  return (type === GET || type === CLEAR) && typeof requestId === 'string'
}

function isHubReply(data: unknown): data is HubReply {
  if (!data || typeof data !== 'object') {
    return false
  }
  const { type } = data as Record<string, unknown>
  return type === READY || type === TOKENS || type === CLEARED
}

/**
 * The hub's answer to a message from a page it allows: the tokens kept for that page's Synapse session (and none for
 * another session, whose tokens it then drops), or the removal of everything kept. Anything else gets no answer.
 */
export function answerLoginTokenHandoffRequest(
  data: unknown,
): HubReply | undefined {
  if (!isHubRequest(data)) {
    return undefined
  }
  if (data.type === CLEAR) {
    handoffStorageKeys().forEach(removeStoredHandoff)
    return { type: CLEARED, requestId: data.requestId }
  }
  const key = storageKey(data)
  const stored = readStoredHandoff(key)
  if (
    stored &&
    stored.synapseSession === data.synapseSession &&
    isUsable(stored.tokens)
  ) {
    return { type: TOKENS, requestId: data.requestId, tokens: stored.tokens }
  }
  // Kept for another Synapse session (signed out, or another user since), or expired: of no use to anyone now.
  if (stored) {
    removeStoredHandoff(key)
  }
  return { type: TOKENS, requestId: data.requestId, tokens: null }
}

/**
 * Runs the hub, in the sign-in site's hub page: answers the page that frames it when that page's origin is one of
 * `allowedOrigins`, and tells it that the hub is ready.
 * @returns a function that stops the hub
 */
export function serveLoginTokenHandoff(
  allowedOrigins: readonly string[],
): () => void {
  const parent = window.parent
  function onMessage(event: MessageEvent) {
    if (event.source !== parent || !allowedOrigins.includes(event.origin)) {
      return
    }
    const reply = answerLoginTokenHandoffRequest(event.data)
    if (reply) {
      parent.postMessage(reply, event.origin)
    }
  }
  window.addEventListener('message', onMessage)
  // A message whose target origin is not the parent's is dropped, so only an allowed parent hears this.
  allowedOrigins.forEach(origin => parent.postMessage({ type: READY }, origin))
  return () => window.removeEventListener('message', onMessage)
}

/*
 * Loads the hub in a hidden frame, sends it the request once it is ready, and resolves with its reply, or with null
 * when it has not answered within the timeout (the sign-in site has no hub, or is down).
 */
function askHub<T extends HubReply>(
  hubUrl: string,
  request: HubRequestBody,
  timeoutMs: number,
): Promise<T | null> {
  const hubOrigin = new URL(hubUrl).origin
  const requestId = generateState()
  return new Promise(resolve => {
    const frame = document.createElement('iframe')
    frame.setAttribute('aria-hidden', 'true')
    frame.tabIndex = -1
    frame.title = 'Signing in to the login service'
    Object.assign(frame.style, {
      position: 'fixed',
      left: '-1000px',
      top: '0',
      width: '0',
      height: '0',
      border: '0',
      visibility: 'hidden',
    })
    const timer = setTimeout(() => finish(null), timeoutMs)
    function finish(reply: T | null) {
      clearTimeout(timer)
      window.removeEventListener('message', onMessage)
      frame.remove()
      resolve(reply)
    }
    function onMessage(event: MessageEvent) {
      if (event.origin !== hubOrigin || !isHubReply(event.data)) {
        return
      }
      if (event.data.type === READY) {
        frame.contentWindow?.postMessage({ ...request, requestId }, hubOrigin)
      } else if (event.data.requestId === requestId) {
        finish(event.data as T)
      }
    }
    window.addEventListener('message', onMessage)
    frame.src = hubUrl
    document.body.appendChild(frame)
  })
}

/**
 * In the web client: asks the sign-in site's hub for the tokens of `client` that came with the Synapse session of
 * `synapseAccessToken`.
 * @returns the tokens, or null when the hub has none for this session or does not answer
 */
export async function requestHandedOffLoginTokens(
  hubUrl: string,
  client: LoginServiceClient,
  synapseAccessToken: string,
  timeoutMs = LOGIN_TOKEN_HANDOFF_TIMEOUT_MS,
): Promise<LoginTokens | null> {
  const reply = await askHub<Extract<HubReply, { type: typeof TOKENS }>>(
    hubUrl,
    {
      type: GET,
      issuer: client.issuer,
      clientId: client.clientId,
      synapseSession: await synapseSessionOf(synapseAccessToken),
    },
    timeoutMs,
  )
  return reply?.tokens ?? null
}

/**
 * In the web client, at Synapse's sign-out: has the sign-in site's hub drop every token it keeps.
 * @returns true if the hub confirmed it
 */
export async function clearHandedOffLoginTokens(
  hubUrl: string,
  timeoutMs = LOGIN_TOKEN_HANDOFF_TIMEOUT_MS,
): Promise<boolean> {
  return (await askHub(hubUrl, { type: CLEAR }, timeoutMs)) != null
}
