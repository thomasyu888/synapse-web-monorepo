/**
 * Synapse's password sign-in in login-service mode ({@link LoginServiceSettings}): the browser sends the password to the
 * login service's token endpoint, and Synapse gets only the login service's ID token, which it exchanges for a Synapse
 * session. The access and refresh tokens are for the identity broker, which Synapse must never hold.
 */
import { doPost } from '@/synapse-client/HttpClient'
import { returnIfTwoFactorAuthError } from '@/synapse-client/SynapseClientUtils'
import { BackendDestinationEnum } from '@/utils/functions/getEndpoint'
import { OAUTH2_PROVIDERS } from '@/utils/SynapseConstants'
import { TwoFactorAuthErrorResponse } from '@sage-bionetworks/synapse-client/generated/models/TwoFactorAuthErrorResponse'
import { SynapseClientError } from '@sage-bionetworks/synapse-client/util/SynapseClientError'
import { LoginResponse } from '@sage-bionetworks/synapse-types'
import { getIdentityBrokerConfig } from './IdentityBrokerClient'
import {
  LoginServiceError,
  LoginTokens,
  signInWithPassword,
} from './IdentityBrokerLogin'
import { LoginServiceSettings } from './LoginServiceSettings'
import {
  LoginServiceClient,
  storeLoginTokensForHandoff,
} from './LoginTokenHandoff'
import { base64UrlDecode } from './pkce'

export const ID_TOKEN_SESSION_PATH = '/auth/v1/oauth2/session/idToken'

/** Synapse's own message for a wrong user name or password, so the page reads as it always has */
export const INCORRECT_USERNAME_OR_PASSWORD_MESSAGE =
  'The provided username/password combination is incorrect'

export function verificationLinkSentMessage(email: string | undefined) {
  return `We sent a verification link to ${email ?? 'your email address'}. Open it, then sign in again.`
}

export function noSynapseAccountMessage(email: string | undefined) {
  return email
    ? `There is no Synapse account for ${email}.`
    : 'There is no Synapse account for this sign-in.'
}

export const ID_TOKEN_REFUSED_MESSAGE =
  'Synapse could not verify your sign-in. Please try again.'

const EMAIL_NOT_VERIFIED = 'EMAIL_NOT_VERIFIED'

/** A password sign-in that the login service accepted, whose tokens go to the web client once Synapse's session exists */
export type LoginServicePasswordSignIn = {
  client: LoginServiceClient
  tokens: LoginTokens
  email?: string
}

type IdTokenClaims = { email?: string; email_verified?: boolean }

/** The claims of a JWT, read without checking its signature: only to word messages; Synapse checks the token. */
export function readIdTokenClaims(idToken: string): IdTokenClaims {
  try {
    const payload = base64UrlDecode(idToken.split('.')[1])
    return JSON.parse(new TextDecoder().decode(payload)) as IdTokenClaims
  } catch {
    return {}
  }
}

/**
 * Exchanges the login service's ID token for a Synapse session (`POST /auth/v1/oauth2/session/idToken`).
 * @returns the session, or the 2FA challenge when the user has two-factor authentication on
 * @throws SynapseClientError: 401 for a token Synapse refuses, 403 `EMAIL_NOT_VERIFIED` when the account is not linked
 *   yet and the email address is not verified, 404 when no Synapse account matches
 */
export function exchangeIdTokenForSynapseSession(
  idToken: string,
  endpoint = BackendDestinationEnum.REPO_ENDPOINT,
): Promise<LoginResponse | TwoFactorAuthErrorResponse> {
  return returnIfTwoFactorAuthError(() =>
    doPost<LoginResponse>(
      ID_TOKEN_SESSION_PATH,
      { provider: OAUTH2_PROVIDERS.SAGE_BIONETWORKS, idToken },
      undefined,
      endpoint,
    ),
  )
}

function isEmailNotVerified(error: SynapseClientError) {
  const { errorResponse } = error
  const errorCode =
    errorResponse && 'errorCode' in errorResponse
      ? String(errorResponse.errorCode)
      : undefined
  return (
    error.status === 403 &&
    (errorCode === EMAIL_NOT_VERIFIED ||
      error.reason?.includes(EMAIL_NOT_VERIFIED))
  )
}

function toSignInError(error: unknown, email: string | undefined): Error {
  if (error instanceof LoginServiceError) {
    if (
      error.code === 'invalid_grant' &&
      /invalid user credentials/i.test(error.message)
    ) {
      return new LoginServiceError(
        error.code,
        INCORRECT_USERNAME_OR_PASSWORD_MESSAGE,
      )
    }
    return error
  }
  if (error instanceof SynapseClientError) {
    if (isEmailNotVerified(error)) {
      return new LoginServiceError(
        EMAIL_NOT_VERIFIED,
        verificationLinkSentMessage(email),
      )
    }
    if (error.status === 404) {
      return new LoginServiceError('NOT_FOUND', noSynapseAccountMessage(email))
    }
    if (error.status === 401) {
      return new LoginServiceError(
        'ID_TOKEN_REFUSED',
        error.reason || ID_TOKEN_REFUSED_MESSAGE,
      )
    }
    return new LoginServiceError(`HTTP_${error.status}`, error.reason)
  }
  return error as Error
}

/**
 * Signs in to Synapse with a user name (or email address) and password through the login service.
 * @returns Synapse's answer (a session, or the 2FA challenge), and the login service's sign-in, whose tokens
 *   {@link handOffLoginServiceTokens} keeps for the web client once the Synapse session exists
 * @throws LoginServiceError whose message is for the user: a wrong password, an email address to verify (the login
 *   service sent the link), no Synapse account, or another refusal
 */
export async function signInToSynapseThroughLoginService(
  settings: LoginServiceSettings,
  username: string,
  password: string,
): Promise<{
  response: LoginResponse | TwoFactorAuthErrorResponse
  signIn: LoginServicePasswordSignIn
}> {
  let email: string | undefined
  try {
    const config = await getIdentityBrokerConfig(settings.identityBrokerUrl)
    const tokens = await signInWithPassword(config, username, password)
    if (!tokens.idToken) {
      throw new LoginServiceError(
        'NO_ID_TOKEN',
        'The login service did not say who you are. Please try again.',
      )
    }
    email = readIdTokenClaims(tokens.idToken).email
    const response = await exchangeIdTokenForSynapseSession(tokens.idToken)
    return {
      response,
      signIn: {
        client: { issuer: config.issuer, clientId: tokens.clientId! },
        tokens,
        email,
      },
    }
  } catch (e) {
    throw toSignInError(e, email)
  }
}

/**
 * Keeps the login service's tokens of `signIn` for the web client, bound to the Synapse session it led to. A failure
 * is only logged: the user is signed in to Synapse, and the web client can still sign in to the login service itself.
 */
export async function handOffLoginServiceTokens(
  signIn: LoginServicePasswordSignIn,
  synapseAccessToken: string,
): Promise<void> {
  try {
    await storeLoginTokensForHandoff(
      signIn.client,
      signIn.tokens,
      synapseAccessToken,
    )
  } catch (err) {
    console.warn(
      'Could not keep the login-service tokens for the web client',
      err,
    )
  }
}
