/**
 * Sign-in to the login service (Keycloak in the sandbox, Cognito later) with its broker app client, by the OAuth 2.0
 * authorization code flow with PKCE (S256). Synapse is not involved: the tokens are the user's proof of identity to
 * the identity broker, so Synapse must never hold or mint them. They are kept in sessionStorage, so they last for the
 * browser tab.
 *
 * When Synapse's own sign-in goes through the same login service (its realm's SAGE_BIONETWORKS provider), the user
 * already has a session there, and the broker's token comes without showing anything: a hidden frame asks with
 * `prompt=none`. Only when the login service answers that the user must interact (no session) does the sign-in show
 * it, in a popup or a redirect. Synapse's sign-out ends that session too ({@link signOutOfLoginServices}).
 *
 * When the user signed in to Synapse with their password on Synapse's sign-in site in login-service mode, there is no
 * such session (the site sent the password to the login service's token endpoint), and the site hands its tokens over
 * instead ({@link requestHandedOffLoginTokens}); a sign-in tries them after this tab's own.
 */
import {
  BackendDestinationEnum,
  getEndpoint,
} from '@/utils/functions/getEndpoint'
import { getOneSageBaseUrl } from '@/utils/hooks/useOneSageURL'
import {
  getIdentityBrokerConfig,
  IdentityBrokerConfig,
} from './IdentityBrokerClient'
import {
  clearHandedOffLoginTokens,
  LOGIN_TOKEN_HANDOFF_PATH,
  LoginServiceClient,
  requestHandedOffLoginTokens,
  takeAllHandedOffLoginTokens,
} from './LoginTokenHandoff'
import {
  computeCodeChallenge,
  generateCodeVerifier,
  generateState,
} from './pkce'

export const IDENTITY_BROKER_TOKENS_STORAGE_KEY_PREFIX =
  'identityBroker.tokens:'
export const IDENTITY_BROKER_PENDING_LOGIN_STORAGE_KEY_PREFIX =
  'identityBroker.pendingLogin:'
/** The sign-in sites whose hub handed this tab tokens, whose copies Synapse's sign-out drops */
export const IDENTITY_BROKER_HANDOFF_HUBS_STORAGE_KEY =
  'identityBroker.handoffHubs'

/*
 * The popup lands back on this same-origin path, where the opener reads the code from its URL. Any small static file
 * of the app works (the login service accepts every path under the app's origin); robots.txt is in every Synapse web
 * app and loads nothing else.
 */
export const DEFAULT_POPUP_REDIRECT_PATH = '/robots.txt'

/*
 * The hidden frame of a silent sign-in lands on this path. A frame's page must let pages of its own origin frame it:
 * the Synapse web client's server sends X-Frame-Options SAMEORIGIN for robots.txt (DENY elsewhere).
 */
export const DEFAULT_SILENT_REDIRECT_PATH = '/robots.txt'

/** How long a silent sign-in waits for the login service's answer before the sign-in shows the login service */
export const SILENT_SIGN_IN_TIMEOUT_MS = 10_000

/**
 * The login service's answers to `prompt=none` that mean the user has to see it (OpenID Connect Core 3.1.2.6): no
 * session there, or a step only the user can take. A silent sign-in that times out counts too.
 */
export const INTERACTION_REQUIRED_ERRORS: readonly string[] = [
  'login_required',
  'interaction_required',
  'consent_required',
  'account_selection_required',
  'SILENT_TIMEOUT',
]

// How long Synapse's sign-out waits for the login service before it carries on
const SIGN_OUT_TIMEOUT_MS = 3_000

// Renew the access token a little before it expires, so a request does not reach the broker with a stale token.
const EXPIRY_SKEW_MS = 30_000
const POPUP_POLL_INTERVAL_MS = 250
const SILENT_POLL_INTERVAL_MS = 100
const POPUP_TIMEOUT_MS = 5 * 60_000
const OIDC_SCOPE = 'openid email'

export type LoginTokens = {
  accessToken: string
  refreshToken?: string
  idToken?: string
  /** epoch ms */
  expiresAt: number
  /** epoch ms */
  refreshExpiresAt?: number
  /**
   * The client the login service issued the tokens to, when it is not the broker's web client: Synapse's sign-in
   * site's direct-login client, for tokens it handed over. They are refreshed and ended as that client.
   */
  clientId?: string
}

type PendingLogin = {
  codeVerifier: string
  redirectUri: string
  clientId: string
  issuer: string
  tokenEndpoint: string
  /** Where a redirect sign-in returns the user once the code is exchanged */
  returnTo?: string
}

type TokenEndpointResponse = {
  access_token: string
  expires_in?: number
  refresh_token?: string
  refresh_expires_in?: number
  id_token?: string
  token_type?: string
}

export type LoginMode = 'popup' | 'redirect'

export class LoginServiceError extends Error {
  readonly code: string
  constructor(code: string, message: string) {
    super(message)
    this.name = 'LoginServiceError'
    this.code = code
  }
}

/** Thrown when the page is navigating to the login service; the operation can be retried once the user is back. */
export class LoginRedirectInProgressError extends LoginServiceError {
  constructor() {
    super(
      'LOGIN_REDIRECT',
      'Signing in to the login service. Try again once you are back on this page.',
    )
    this.name = 'LoginRedirectInProgressError'
  }
}

function tokensStorageKey(issuer: string, clientId: string) {
  return `${IDENTITY_BROKER_TOKENS_STORAGE_KEY_PREFIX}${issuer}|${clientId}`
}

/*
 * The tokens this page has seen, by storage key. Synapse's sign-out ends the login-service session with them, and the
 * Synapse web client clears sessionStorage before it calls the session manager's clearSession.
 */
const knownTokens = new Map<string, LoginTokens>()

// The hub pages that handed this tab tokens, kept in memory for the same reason.
const knownHandoffHubs = new Set<string>()

function pendingLoginStorageKey(state: string) {
  return `${IDENTITY_BROKER_PENDING_LOGIN_STORAGE_KEY_PREFIX}${state}`
}

function safeSessionStorageGet<T>(key: string): T | null {
  try {
    const value = sessionStorage.getItem(key)
    return value ? (JSON.parse(value) as T) : null
  } catch (err) {
    console.warn(`Unable to read from sessionStorage: ${key}`, err)
    return null
  }
}

function safeSessionStorageSet(key: string, value: unknown) {
  try {
    sessionStorage.setItem(key, JSON.stringify(value))
  } catch (err) {
    console.warn(`Unable to write to sessionStorage: ${key}`, err)
  }
}

function safeSessionStorageRemove(key: string) {
  try {
    sessionStorage.removeItem(key)
  } catch (err) {
    console.warn(`Unable to remove from sessionStorage: ${key}`, err)
  }
}

export function getStoredLoginTokens(
  config: Pick<IdentityBrokerConfig, 'issuer' | 'webClientId'>,
): LoginTokens | null {
  const key = tokensStorageKey(config.issuer, config.webClientId)
  const tokens = safeSessionStorageGet<LoginTokens>(key)
  if (tokens) {
    knownTokens.set(key, tokens)
  }
  return tokens
}

/**
 * Remembers the login-service tokens in sessionStorage, so that {@link signOutOfLoginServices} can still end their
 * session after sessionStorage has been cleared. The session manager calls it when it starts.
 */
export function rememberStoredLoginTokens() {
  try {
    for (let i = 0; i < sessionStorage.length; i++) {
      const key = sessionStorage.key(i)
      if (key?.startsWith(IDENTITY_BROKER_TOKENS_STORAGE_KEY_PREFIX)) {
        const tokens = safeSessionStorageGet<LoginTokens>(key)
        if (tokens) {
          knownTokens.set(key, tokens)
        }
      }
    }
  } catch (err) {
    console.warn('Unable to read the login-service tokens', err)
  }
  safeSessionStorageGet<string[]>(
    IDENTITY_BROKER_HANDOFF_HUBS_STORAGE_KEY,
  )?.forEach(hub => knownHandoffHubs.add(hub))
}

function toLoginTokens(
  response: TokenEndpointResponse,
  previous: LoginTokens | null,
  clientId: string | undefined,
): LoginTokens {
  const now = Date.now()
  return {
    accessToken: response.access_token,
    // A refresh response may omit the refresh token, meaning the current one stays valid.
    refreshToken: response.refresh_token ?? previous?.refreshToken,
    idToken: response.id_token ?? previous?.idToken,
    expiresAt: now + (response.expires_in ?? 300) * 1000,
    refreshExpiresAt:
      response.refresh_expires_in != null && response.refresh_expires_in > 0
        ? now + response.refresh_expires_in * 1000
        : previous?.refreshExpiresAt,
    clientId,
  }
}

function saveTokens(issuer: string, webClientId: string, tokens: LoginTokens) {
  safeSessionStorageSet(tokensStorageKey(issuer, webClientId), tokens)
  knownTokens.set(tokensStorageKey(issuer, webClientId), tokens)
  return tokens
}

function storeTokens(
  issuer: string,
  webClientId: string,
  response: TokenEndpointResponse,
) {
  const previous = safeSessionStorageGet<LoginTokens>(
    tokensStorageKey(issuer, webClientId),
  )
  return saveTokens(
    issuer,
    webClientId,
    toLoginTokens(response, previous, previous?.clientId),
  )
}

export function clearLoginTokens(
  config: Pick<IdentityBrokerConfig, 'issuer' | 'webClientId'>,
) {
  const key = tokensStorageKey(config.issuer, config.webClientId)
  safeSessionStorageRemove(key)
  knownTokens.delete(key)
}

export function isAccessTokenFresh(
  tokens: LoginTokens | null,
  now = Date.now(),
) {
  return tokens != null && tokens.expiresAt - EXPIRY_SKEW_MS > now
}

function canRefresh(tokens: LoginTokens | null, now = Date.now()) {
  return (
    tokens?.refreshToken != null &&
    (tokens.refreshExpiresAt == null || tokens.refreshExpiresAt > now)
  )
}

async function postToTokenEndpoint(
  tokenEndpoint: string,
  params: Record<string, string>,
): Promise<TokenEndpointResponse> {
  let response: Response
  try {
    response = await fetch(tokenEndpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(params).toString(),
    })
  } catch (e) {
    throw new LoginServiceError(
      'NETWORK_ERROR',
      `Could not reach the login service: ${(e as Error).message}`,
    )
  }
  if (!response.ok) {
    let code = `HTTP_${response.status}`
    let description = `The login service answered with HTTP status ${response.status}`
    try {
      const body = (await response.json()) as Record<string, unknown>
      if (typeof body.error === 'string') code = body.error
      if (typeof body.error_description === 'string') {
        description = body.error_description
      }
    } catch {
      // Not JSON; keep the status as the description.
    }
    throw new LoginServiceError(code, description)
  }
  return (await response.json()) as TokenEndpointResponse
}

/**
 * Builds the login service's authorization URL, and remembers the PKCE verifier for the callback under the `state`.
 */
export async function createAuthorizationRequest(
  config: IdentityBrokerConfig,
  redirectUri: string,
  options: { prompt?: 'none' | 'login'; returnTo?: string } = {},
): Promise<{ url: string; state: string }> {
  const codeVerifier = generateCodeVerifier()
  const codeChallenge = await computeCodeChallenge(codeVerifier)
  const state = generateState()

  const pending: PendingLogin = {
    codeVerifier,
    redirectUri,
    clientId: config.webClientId,
    issuer: config.issuer,
    tokenEndpoint: config.tokenEndpoint,
    returnTo: options.returnTo,
  }
  safeSessionStorageSet(pendingLoginStorageKey(state), pending)

  const url = new URL(config.authorizationEndpoint)
  url.searchParams.set('response_type', 'code')
  url.searchParams.set('client_id', config.webClientId)
  url.searchParams.set('redirect_uri', redirectUri)
  url.searchParams.set('scope', OIDC_SCOPE)
  url.searchParams.set('state', state)
  url.searchParams.set('code_challenge', codeChallenge)
  url.searchParams.set('code_challenge_method', 'S256')
  if (options.prompt) {
    url.searchParams.set('prompt', options.prompt)
  }
  return { url: url.toString(), state }
}

/**
 * True when the URL is the login service's answer to an authorization request this tab started.
 */
export function isLoginCallbackUrl(url: URL): boolean {
  const state = url.searchParams.get('state')
  return (
    state != null &&
    (url.searchParams.has('code') || url.searchParams.has('error')) &&
    safeSessionStorageGet<PendingLogin>(pendingLoginStorageKey(state)) != null
  )
}

/**
 * Exchanges the code in a callback URL for tokens, using the PKCE verifier remembered under its `state`.
 * @returns the tokens, and where a redirect sign-in should return the user
 */
export async function completeLoginFromCallbackUrl(
  url: URL,
): Promise<{ tokens: LoginTokens; returnTo?: string }> {
  const state = url.searchParams.get('state')
  const pending = state
    ? safeSessionStorageGet<PendingLogin>(pendingLoginStorageKey(state))
    : null
  if (!state || !pending) {
    throw new LoginServiceError(
      'INVALID_STATE',
      'The sign-in answer does not match a sign-in started in this tab. Please try signing in again.',
    )
  }
  // A state is good for one exchange only.
  safeSessionStorageRemove(pendingLoginStorageKey(state))

  const error = url.searchParams.get('error')
  if (error) {
    throw new LoginServiceError(
      error,
      url.searchParams.get('error_description') ??
        `The login service refused the sign-in (${error})`,
    )
  }
  const response = await postToTokenEndpoint(pending.tokenEndpoint, {
    grant_type: 'authorization_code',
    code: url.searchParams.get('code')!,
    redirect_uri: pending.redirectUri,
    client_id: pending.clientId,
    code_verifier: pending.codeVerifier,
  })
  return {
    tokens: storeTokens(pending.issuer, pending.clientId, response),
    returnTo: pending.returnTo,
  }
}

/**
 * Gets a new access token with the stored refresh token. Clears the stored tokens if the login service refuses it.
 */
export async function refreshLoginTokens(
  config: IdentityBrokerConfig,
): Promise<LoginTokens> {
  const tokens = getStoredLoginTokens(config)
  if (!canRefresh(tokens)) {
    throw new LoginServiceError(
      'LOGIN_REQUIRED',
      'Sign in to the login service.',
    )
  }
  try {
    const response = await postToTokenEndpoint(config.tokenEndpoint, {
      grant_type: 'refresh_token',
      refresh_token: tokens!.refreshToken!,
      client_id: tokens!.clientId ?? config.webClientId,
    })
    return storeTokens(config.issuer, config.webClientId, response)
  } catch (e) {
    clearLoginTokens(config)
    throw e
  }
}

/**
 * Signs in to the login service with a user name (or email address) and password, as the broker's direct-login client
 * (`directLoginClientId`, Synapse's sign-in site). The tokens are returned, not stored: the ID token is for Synapse,
 * and the access and refresh tokens for the web client, which the sign-in site hands over (LoginTokenHandoff).
 * @throws LoginServiceError with the login service's error, e.g. `invalid_grant` for a wrong password
 */
export async function signInWithPassword(
  config: IdentityBrokerConfig,
  username: string,
  password: string,
): Promise<LoginTokens> {
  const clientId = config.directLoginClientId
  if (!clientId) {
    throw new LoginServiceError(
      'NO_DIRECT_LOGIN_CLIENT',
      'The login service does not take passwords from this page.',
    )
  }
  const response = await postToTokenEndpoint(config.tokenEndpoint, {
    grant_type: 'password',
    client_id: clientId,
    username,
    password,
    scope: OIDC_SCOPE,
  })
  return toLoginTokens(response, null, clientId)
}

/** The sign-in site's hub page, which hands over the tokens of a password sign-in there */
export function getLoginTokenHandoffUrl(): string {
  const signInSite = getOneSageBaseUrl(
    window.location.hostname,
    getEndpoint(BackendDestinationEnum.REPO_ENDPOINT),
  )
  return `${signInSite}${LOGIN_TOKEN_HANDOFF_PATH}`
}

/**
 * Takes over the tokens that Synapse's sign-in site kept from a password sign-in to the Synapse session of
 * `synapseAccessToken`, and stores them as this tab's. Nothing happens when the broker has no direct-login client.
 * @returns the tokens, or null when the sign-in site has none for that session
 */
export async function pickUpHandedOffLoginTokens(
  config: IdentityBrokerConfig,
  synapseAccessToken: string,
): Promise<LoginTokens | null> {
  if (!config.directLoginClientId || typeof document === 'undefined') {
    return null
  }
  const hubUrl = getLoginTokenHandoffUrl()
  const tokens = await requestHandedOffLoginTokens(
    hubUrl,
    { issuer: config.issuer, clientId: config.directLoginClientId },
    synapseAccessToken,
  )
  if (!tokens) {
    return null
  }
  knownHandoffHubs.add(hubUrl)
  safeSessionStorageSet(IDENTITY_BROKER_HANDOFF_HUBS_STORAGE_KEY, [
    ...knownHandoffHubs,
  ])
  return saveTokens(config.issuer, config.webClientId, {
    ...tokens,
    clientId: config.directLoginClientId,
  })
}

function defaultPopupRedirectUri() {
  return `${window.location.origin}${DEFAULT_POPUP_REDIRECT_PATH}`
}

function defaultSilentRedirectUri() {
  return `${window.location.origin}${DEFAULT_SILENT_REDIRECT_PATH}`
}

/** True for an error that means the login service has to be shown to the user, rather than a failure */
export function isInteractionRequired(err: unknown): boolean {
  return (
    err instanceof LoginServiceError &&
    INTERACTION_REQUIRED_ERRORS.includes(err.code)
  )
}

const silentSignInsInFlight = new Map<string, Promise<LoginTokens>>()

/**
 * Signs in without showing anything: asks the login service with `prompt=none` in a hidden frame, which it sends back
 * to `redirectUri` (same origin) with a code when the user has a session there, as after signing in to Synapse through
 * it. Concurrent calls share one frame.
 * @throws LoginServiceError with the login service's error (`login_required` when there is no session), or
 *   SILENT_TIMEOUT; {@link isInteractionRequired} tells whether showing the login service would help
 */
export function signInSilently(
  config: IdentityBrokerConfig,
  options: { redirectUri?: string; timeoutMs?: number } = {},
): Promise<LoginTokens> {
  const key = tokensStorageKey(config.issuer, config.webClientId)
  let inFlight = silentSignInsInFlight.get(key)
  if (!inFlight) {
    inFlight = runSilentSignIn(
      config,
      options.redirectUri ?? defaultSilentRedirectUri(),
      options.timeoutMs ?? SILENT_SIGN_IN_TIMEOUT_MS,
    ).finally(() => silentSignInsInFlight.delete(key))
    silentSignInsInFlight.set(key, inFlight)
  }
  return inFlight
}

async function runSilentSignIn(
  config: IdentityBrokerConfig,
  redirectUri: string,
  timeoutMs: number,
): Promise<LoginTokens> {
  const { url, state } = await createAuthorizationRequest(config, redirectUri, {
    prompt: 'none',
  })
  let callbackUrl: URL
  try {
    callbackUrl = await waitForFrameCallback(url, redirectUri, state, timeoutMs)
  } catch (e) {
    // No answer is coming for this state.
    safeSessionStorageRemove(pendingLoginStorageKey(state))
    throw e
  }
  const { tokens } = await completeLoginFromCallbackUrl(callbackUrl)
  return tokens
}

function waitForFrameCallback(
  url: string,
  redirectUri: string,
  state: string,
  timeoutMs: number,
): Promise<URL> {
  return new Promise<URL>((resolve, reject) => {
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
    const startedAt = Date.now()
    function finish() {
      clearInterval(timer)
      frame.removeEventListener('load', check)
      frame.remove()
    }
    function check() {
      let href: string | undefined
      try {
        href = frame.contentWindow?.location.href
      } catch {
        // While the frame shows the login service, its location belongs to another origin and cannot be read.
      }
      if (href?.startsWith(redirectUri)) {
        const answer = new URL(href)
        if (
          answer.searchParams.get('state') === state &&
          (answer.searchParams.has('code') || answer.searchParams.has('error'))
        ) {
          finish()
          resolve(answer)
          return
        }
      }
      if (Date.now() - startedAt > timeoutMs) {
        finish()
        reject(
          new LoginServiceError(
            'SILENT_TIMEOUT',
            'The login service did not answer the silent sign-in.',
          ),
        )
      }
    }
    const timer = setInterval(check, SILENT_POLL_INTERVAL_MS)
    frame.addEventListener('load', check)
    frame.src = url
    document.body.appendChild(frame)
  })
}

/**
 * Signs in in a popup window. When the user already has a session at the login service, the popup closes again
 * without asking anything.
 * @returns null if the browser blocked the popup
 */
export async function signInWithPopup(
  config: IdentityBrokerConfig,
  redirectUri: string = defaultPopupRedirectUri(),
): Promise<LoginTokens | null> {
  // Open the window before any await, so it still counts as part of the user's click.
  const popup = window.open(
    'about:blank',
    'identity-broker-sign-in',
    'popup,width=520,height=680',
  )
  if (!popup) {
    return null
  }
  try {
    const { url } = await createAuthorizationRequest(config, redirectUri)
    popup.location.href = url
    const callbackUrl = await waitForPopupCallback(popup, redirectUri)
    const { tokens } = await completeLoginFromCallbackUrl(callbackUrl)
    return tokens
  } finally {
    popup.close()
  }
}

function waitForPopupCallback(
  popup: Window,
  redirectUri: string,
): Promise<URL> {
  const startedAt = Date.now()
  return new Promise<URL>((resolve, reject) => {
    const timer = setInterval(() => {
      if (popup.closed) {
        clearInterval(timer)
        reject(
          new LoginServiceError(
            'POPUP_CLOSED',
            'The sign-in window was closed.',
          ),
        )
        return
      }
      if (Date.now() - startedAt > POPUP_TIMEOUT_MS) {
        clearInterval(timer)
        reject(new LoginServiceError('POPUP_TIMEOUT', 'Sign-in timed out.'))
        return
      }
      let href: string
      try {
        href = popup.location.href
      } catch {
        // While the popup shows the login service, its location belongs to another origin and cannot be read.
        return
      }
      if (href.startsWith(redirectUri)) {
        const url = new URL(href)
        if (url.searchParams.has('code') || url.searchParams.has('error')) {
          clearInterval(timer)
          resolve(url)
        }
      }
    }, POPUP_POLL_INTERVAL_MS)
  })
}

/**
 * Sends this page to the login service. It comes back to the current URL, where {@link getLoginAccessToken} or
 * `useIdentityBrokerLogin` completes the sign-in.
 */
export async function startLoginRedirect(config: IdentityBrokerConfig) {
  const here = new URL(window.location.href)
  const redirectUri = `${here.origin}${here.pathname}`
  const { url } = await createAuthorizationRequest(config, redirectUri, {
    returnTo: here.toString(),
  })
  window.location.assign(url)
}

/**
 * Completes a redirect sign-in if the current page is its callback, and removes the code from the address bar.
 * @returns true if a sign-in was completed
 */
export async function completeLoginRedirectIfPresent(): Promise<boolean> {
  if (typeof window === 'undefined') {
    return false
  }
  const here = new URL(window.location.href)
  if (!isLoginCallbackUrl(here)) {
    return false
  }
  const { returnTo } = await completeLoginFromCallbackUrl(here)
  const cleaned = returnTo ? new URL(returnTo) : here
  if (!returnTo) {
    for (const param of ['code', 'state', 'session_state', 'iss', 'error']) {
      cleaned.searchParams.delete(param)
    }
  }
  window.history.replaceState(window.history.state, '', cleaned.toString())
  return true
}

export type GetLoginAccessTokenOptions = {
  /** If false, never shows the login service; throws LOGIN_REQUIRED instead. Default true. */
  interactive?: boolean
  /** How to show the login service. A blocked popup falls back to a redirect. Default 'popup'. */
  mode?: LoginMode
  /**
   * If true, first signs in without showing anything ({@link signInSilently}), and shows the login service only when
   * it answers that the user must interact. Default true; false when the caller knows that already, so a popup opens
   * right after the user's click.
   */
  silent?: boolean
  /**
   * The user's Synapse access token. With it, a silent sign-in first takes over the tokens of a password sign-in on
   * Synapse's sign-in site, if that sign-in was to this Synapse session ({@link pickUpHandedOffLoginTokens}).
   */
  synapseAccessToken?: string
}

/**
 * Returns a fresh login-service access token for the broker at `brokerUrl`: the stored one, a refreshed one, or one
 * from a new sign-in.
 * @throws LoginRedirectInProgressError if the page is being sent to the login service
 */
export function getLoginAccessToken(
  brokerUrl: string,
  options: GetLoginAccessTokenOptions = {},
): Promise<string> {
  // Concurrent uploads share one sign-in rather than each opening a popup.
  const key = `${brokerUrl}|${options.interactive ?? true}|${options.silent ?? true}`
  let inFlight = loginsInFlight.get(key)
  if (!inFlight) {
    inFlight = resolveLoginAccessToken(brokerUrl, options).finally(() =>
      loginsInFlight.delete(key),
    )
    loginsInFlight.set(key, inFlight)
  }
  return inFlight
}

const loginsInFlight = new Map<string, Promise<string>>()

async function resolveLoginAccessToken(
  brokerUrl: string,
  options: GetLoginAccessTokenOptions,
): Promise<string> {
  const { interactive = true, mode = 'popup', silent = true } = options
  const config = await getIdentityBrokerConfig(brokerUrl)

  await completeLoginRedirectIfPresent()

  const tokens = getStoredLoginTokens(config)
  if (isAccessTokenFresh(tokens)) {
    return tokens!.accessToken
  }
  if (canRefresh(tokens)) {
    try {
      return (await refreshLoginTokens(config)).accessToken
    } catch {
      // The login service ended the session; sign in again below.
    }
  }
  if (silent && options.synapseAccessToken) {
    const handedOff = await pickUpHandedOffLoginTokens(
      config,
      options.synapseAccessToken,
    )
    if (isAccessTokenFresh(handedOff)) {
      return handedOff!.accessToken
    }
    if (canRefresh(handedOff)) {
      try {
        return (await refreshLoginTokens(config)).accessToken
      } catch {
        // The login service ended that session; sign in again below.
      }
    }
  }
  if (silent && typeof document !== 'undefined') {
    try {
      return (await signInSilently(config)).accessToken
    } catch (e) {
      if (!isInteractionRequired(e)) {
        throw e
      }
      // No session at the login service: show it below, if allowed.
    }
  }
  if (!interactive) {
    throw new LoginServiceError(
      'LOGIN_REQUIRED',
      'Sign in to the login service.',
    )
  }
  if (mode === 'popup') {
    const fromPopup = await signInWithPopup(config)
    if (fromPopup) {
      return fromPopup.accessToken
    }
  }
  await startLoginRedirect(config)
  throw new LoginRedirectInProgressError()
}

/**
 * Forgets this tab's login-service tokens for the broker. The user's session at the login service itself remains.
 */
export async function signOutOfIdentityBroker(brokerUrl: string) {
  clearLoginTokens(await getIdentityBrokerConfig(brokerUrl))
}

/*
 * Posts the refresh token and client id to the login service's `end_session_endpoint` (from its OpenID discovery
 * document), which Keycloak accepts from a public client; it ends the whole session, Synapse's sign-in included.
 */
async function endLoginServiceSession({
  issuer,
  clientId,
  tokens,
}: HandedOffOrStoredTokens) {
  if (!tokens.refreshToken) {
    return
  }
  const abort = new AbortController()
  const timer = setTimeout(() => abort.abort(), SIGN_OUT_TIMEOUT_MS)
  try {
    const discovery = (await (
      await fetch(`${issuer}/.well-known/openid-configuration`, {
        signal: abort.signal,
      })
    ).json()) as { end_session_endpoint?: string }
    if (!discovery.end_session_endpoint) {
      return
    }
    await fetch(discovery.end_session_endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: tokens.clientId ?? clientId,
        refresh_token: tokens.refreshToken,
      }).toString(),
      signal: abort.signal,
    })
  } catch (err) {
    console.warn(`Could not sign out of the login service ${issuer}`, err)
  } finally {
    clearTimeout(timer)
  }
}

type HandedOffOrStoredTokens = LoginServiceClient & { tokens: LoginTokens }

function takeKnownTokens(): HandedOffOrStoredTokens[] {
  rememberStoredLoginTokens()
  const taken: HandedOffOrStoredTokens[] = []
  for (const [key, tokens] of knownTokens) {
    safeSessionStorageRemove(key)
    const separator = key.lastIndexOf('|')
    if (separator >= 0) {
      taken.push({
        issuer: key.slice(
          IDENTITY_BROKER_TOKENS_STORAGE_KEY_PREFIX.length,
          separator,
        ),
        clientId: key.slice(separator + 1),
        tokens,
      })
    }
  }
  knownTokens.clear()
  return taken
}

function takeKnownHandoffHubs(): string[] {
  const hubs = [...knownHandoffHubs]
  knownHandoffHubs.clear()
  safeSessionStorageRemove(IDENTITY_BROKER_HANDOFF_HUBS_STORAGE_KEY)
  return hubs
}

/**
 * Ends the user's session at each login service this page holds tokens of, and forgets the tokens. Synapse's sign-out
 * calls it, so that the next Synapse sign-in through that login service asks who the user is (and a tester can switch
 * users). The tokens are this tab's own, those Synapse's sign-in site kept for the web client (on the sign-in site),
 * and, in the web client, the sign-in site's copies of those it handed over, which its hub drops. Does nothing when
 * there are none, so a Synapse without the identity broker signs out as before. Never throws, and gives up on a login
 * service or hub that has not answered in a few seconds.
 */
export async function signOutOfLoginServices(): Promise<void> {
  const sessions = [...takeKnownTokens(), ...takeAllHandedOffLoginTokens()]
  const hubs = takeKnownHandoffHubs()
  // A handed-over refresh token is both this tab's and the sign-in site's; its session ends once.
  const byRefreshToken = new Map(
    sessions.map(session => [session.tokens.refreshToken, session]),
  )
  await Promise.all([
    ...[...byRefreshToken.values()].map(endLoginServiceSession),
    ...hubs.map(hub =>
      clearHandedOffLoginTokens(hub, SIGN_OUT_TIMEOUT_MS).catch(err =>
        console.warn(`Could not clear the tokens kept by ${hub}`, err),
      ),
    ),
  ])
}
