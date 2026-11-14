/**
 * Client for the identity broker, the only service that can mint a user's AWS session. It takes two tokens: the
 * login service's (proving who the user is) and Synapse's (proving the same user, and used by the broker to check
 * permissions as that user).
 */

export type BrokerPermission = 'read_only' | 'read_write'

/** `GET {brokerUrl}/config` */
export type IdentityBrokerConfig = {
  issuer: string
  webClientId: string
  sdkClientId: string
  authorizationEndpoint: string
  tokenEndpoint: string
  /**
   * The login service's client for Synapse's own sign-in page, which sends the user's password to the token endpoint
   * itself (direct grant). Its access token is for the broker and its ID token for Synapse. Absent where Synapse's sign-in
   * does not go through the login service.
   */
  directLoginClientId?: string
}

/** `POST {brokerUrl}/credentials` */
export type BrokerCredentialsRequest = {
  entityId: string
  permission: BrokerPermission
}

/** Temporary AWS credentials for one user in one project. */
export type BrokerCredentials = {
  accessKeyId: string
  secretAccessKey: string
  sessionToken: string
  /** ISO-8601 */
  expiration: string
  region: string
  /** The S3 endpoint clients should use */
  endpointUrl?: string
  bucket: string
  baseKey?: string
  projectId: string
  userId: string
  readPrefix: string
  /** Present for read_write only */
  writePrefix?: string
  kmsKeyArn: string
  sourceIdentity: string
  sessionArn: string
}

export type KnownBrokerErrorCode =
  | 'NOT_LINKED'
  | 'SYNAPSE_USER_MISMATCH'
  | 'PERMISSION_DENIED'
  | 'NOT_USER_SIGNED_STORAGE'
  | 'ALREADY_LINKED'

/** The broker may add codes; unknown ones are kept as they come */
export type BrokerErrorCode = string

const BROKER_ERROR_MESSAGES: Partial<Record<KnownBrokerErrorCode, string>> = {
  NOT_LINKED:
    'Your sign-in to the login service is not linked to a Synapse account.',
  SYNAPSE_USER_MISMATCH:
    'You are signed in to the login service and to Synapse as different people. Sign out of one and sign in again.',
  PERMISSION_DENIED: 'Synapse does not allow you this access to the file.',
  NOT_USER_SIGNED_STORAGE:
    'This file is not in storage that you sign for yourself.',
}

export class IdentityBrokerError extends Error {
  readonly status: number
  readonly code?: BrokerErrorCode
  readonly reason?: string

  constructor(status: number, code?: BrokerErrorCode, reason?: string) {
    const friendly = code
      ? BROKER_ERROR_MESSAGES[code as KnownBrokerErrorCode]
      : undefined
    super(
      friendly ??
        reason ??
        `The identity broker answered with HTTP status ${status}${code ? ` (${code})` : ''}`,
    )
    this.name = 'IdentityBrokerError'
    this.status = status
    this.code = code
    this.reason = reason
  }
}

export function isIdentityBrokerError(e: unknown): e is IdentityBrokerError {
  return e instanceof IdentityBrokerError
}

export function trimBrokerUrl(brokerUrl: string): string {
  return brokerUrl.replace(/\/+$/, '')
}

async function toBrokerError(response: Response): Promise<IdentityBrokerError> {
  let code: string | undefined
  let reason: string | undefined
  try {
    const body: unknown = await response.json()
    if (body && typeof body === 'object') {
      const { code: c, reason: r } = body as Record<string, unknown>
      code = typeof c === 'string' ? c : undefined
      reason = typeof r === 'string' ? r : undefined
    }
  } catch {
    // The body was not JSON; the status alone describes the failure.
  }
  return new IdentityBrokerError(response.status, code, reason)
}

async function brokerFetch<T>(url: string, init?: RequestInit): Promise<T> {
  let response: Response
  try {
    response = await fetch(url, init)
  } catch (e) {
    throw new IdentityBrokerError(
      0,
      'NETWORK_ERROR',
      `Could not reach the identity broker at ${url}: ${(e as Error).message}`,
    )
  }
  if (!response.ok) {
    throw await toBrokerError(response)
  }
  return (await response.json()) as T
}

const configCache = new Map<string, Promise<IdentityBrokerConfig>>()

/**
 * The login service's issuer and client ids, as the broker publishes them. Cached per broker URL; a failed lookup is
 * not cached.
 */
export function getIdentityBrokerConfig(
  brokerUrl: string,
): Promise<IdentityBrokerConfig> {
  const base = trimBrokerUrl(brokerUrl)
  let config = configCache.get(base)
  if (!config) {
    config = brokerFetch<IdentityBrokerConfig>(`${base}/config`)
    config.catch(() => configCache.delete(base))
    configCache.set(base, config)
  }
  return config
}

export function clearIdentityBrokerConfigCache() {
  configCache.clear()
}

/**
 * Requests temporary AWS credentials for an entity.
 * @param loginAccessToken the login service's access token (audience `identity-broker`)
 * @param synapseAccessToken the caller's Synapse access token
 * @throws IdentityBrokerError with the broker's `code` (401 for a bad login token; 403 or 400 otherwise)
 */
export function requestBrokerCredentials(
  brokerUrl: string,
  loginAccessToken: string,
  synapseAccessToken: string,
  request: BrokerCredentialsRequest,
): Promise<BrokerCredentials> {
  return brokerFetch<BrokerCredentials>(
    `${trimBrokerUrl(brokerUrl)}/credentials`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${loginAccessToken}`,
        'X-Synapse-Authorization': `Bearer ${synapseAccessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(request),
    },
  )
}
