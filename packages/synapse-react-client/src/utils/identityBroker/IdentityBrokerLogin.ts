/**
 * Sign-in to the login service (Keycloak in the sandbox, Cognito later) with its broker app client, by the OAuth 2.0
 * authorization code flow with PKCE (S256). Synapse is not involved: the tokens are the user's proof of identity to
 * the identity broker, so Synapse must never hold or mint them. They are kept in sessionStorage, so they last for the
 * browser tab.
 */
import {
  getIdentityBrokerConfig,
  IdentityBrokerConfig,
} from './IdentityBrokerClient'
import {
  computeCodeChallenge,
  generateCodeVerifier,
  generateState,
} from './pkce'

export const IDENTITY_BROKER_TOKENS_STORAGE_KEY_PREFIX =
  'identityBroker.tokens:'
export const IDENTITY_BROKER_PENDING_LOGIN_STORAGE_KEY_PREFIX =
  'identityBroker.pendingLogin:'

/*
 * The popup lands back on this same-origin path, where the opener reads the code from its URL. Any small static file
 * of the app works (the login service accepts every path under the app's origin); robots.txt is in every Synapse web
 * app and loads nothing else.
 */
export const DEFAULT_POPUP_REDIRECT_PATH = '/robots.txt'

// Renew the access token a little before it expires, so a request does not reach the broker with a stale token.
const EXPIRY_SKEW_MS = 30_000
const POPUP_POLL_INTERVAL_MS = 250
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
  return safeSessionStorageGet<LoginTokens>(
    tokensStorageKey(config.issuer, config.webClientId),
  )
}

function storeTokens(
  issuer: string,
  clientId: string,
  response: TokenEndpointResponse,
) {
  const now = Date.now()
  const previous = safeSessionStorageGet<LoginTokens>(
    tokensStorageKey(issuer, clientId),
  )
  const tokens: LoginTokens = {
    accessToken: response.access_token,
    // A refresh response may omit the refresh token, meaning the current one stays valid.
    refreshToken: response.refresh_token ?? previous?.refreshToken,
    idToken: response.id_token ?? previous?.idToken,
    expiresAt: now + (response.expires_in ?? 300) * 1000,
    refreshExpiresAt:
      response.refresh_expires_in != null && response.refresh_expires_in > 0
        ? now + response.refresh_expires_in * 1000
        : previous?.refreshExpiresAt,
  }
  safeSessionStorageSet(tokensStorageKey(issuer, clientId), tokens)
  return tokens
}

export function clearLoginTokens(
  config: Pick<IdentityBrokerConfig, 'issuer' | 'webClientId'>,
) {
  safeSessionStorageRemove(tokensStorageKey(config.issuer, config.webClientId))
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
  const response = await fetch(tokenEndpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params).toString(),
  })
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
      client_id: config.webClientId,
    })
    return storeTokens(config.issuer, config.webClientId, response)
  } catch (e) {
    clearLoginTokens(config)
    throw e
  }
}

function defaultPopupRedirectUri() {
  return `${window.location.origin}${DEFAULT_POPUP_REDIRECT_PATH}`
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
  const key = `${brokerUrl}|${options.interactive ?? true}`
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
  const { interactive = true, mode = 'popup' } = options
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
