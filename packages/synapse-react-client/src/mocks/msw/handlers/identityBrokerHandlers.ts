import {
  UploadType,
  type UserSignedS3UploadDestination,
} from '@sage-bionetworks/synapse-types'
import { http, HttpResponse } from 'msw'
import {
  BrokerCredentials,
  IdentityBrokerConfig,
} from '@/utils/identityBroker/IdentityBrokerClient'
import { base64UrlEncode } from '@/utils/identityBroker/pkce'

// Fake values only: nothing here points at a real login service, broker or AWS account.
export const MOCK_BROKER_URL = 'http://broker.test/identity-broker/v1'
export const MOCK_LOGIN_ISSUER = 'http://login.test/realms/synapse-id'
export const MOCK_LOGIN_ACCESS_TOKEN = 'mock-login-access-token'
export const MOCK_USER_SIGNED_BUCKET = 'sandbox-user-signed-data'
export const MOCK_USER_SIGNED_STORAGE_LOCATION_ID = 5555
export const MOCK_USER_SIGNED_PROJECT_ID = '9600001'
export const MOCK_USER_SIGNED_USER_ID = '3350396'

export const mockIdentityBrokerConfig: IdentityBrokerConfig = {
  issuer: MOCK_LOGIN_ISSUER,
  webClientId: 'identity-broker-web',
  sdkClientId: 'identity-broker-sdk',
  authorizationEndpoint: `${MOCK_LOGIN_ISSUER}/protocol/openid-connect/auth`,
  tokenEndpoint: `${MOCK_LOGIN_ISSUER}/protocol/openid-connect/token`,
}

export const mockUserSignedS3UploadDestination: UserSignedS3UploadDestination =
  {
    concreteType:
      'org.sagebionetworks.repo.model.file.UserSignedS3UploadDestination',
    storageLocationId: MOCK_USER_SIGNED_STORAGE_LOCATION_ID,
    uploadType: UploadType.S3,
    bucket: MOCK_USER_SIGNED_BUCKET,
    baseKey: '',
    brokerUrl: MOCK_BROKER_URL,
    endpointUrl: 'http://s3.test:4566',
    keyPrefix: `${MOCK_USER_SIGNED_PROJECT_ID}/${MOCK_USER_SIGNED_USER_ID}/`,
  }

export function mockBrokerCredentials(
  permission: 'read_only' | 'read_write',
): BrokerCredentials {
  const readPrefix = `${MOCK_USER_SIGNED_PROJECT_ID}/`
  return {
    accessKeyId: 'ASIAFAKEFAKEFAKE',
    secretAccessKey: 'fake-secret',
    sessionToken: 'fake-session-token',
    expiration: '2030-01-01T00:00:00Z',
    region: 'us-east-1',
    endpointUrl: 'http://s3.test:4566',
    bucket: MOCK_USER_SIGNED_BUCKET,
    baseKey: '',
    projectId: MOCK_USER_SIGNED_PROJECT_ID,
    userId: MOCK_USER_SIGNED_USER_ID,
    readPrefix,
    writePrefix:
      permission === 'read_write'
        ? `${readPrefix}${MOCK_USER_SIGNED_USER_ID}/`
        : undefined,
    kmsKeyArn:
      'arn:aws:kms:us-east-1:000000000000:key/00000000-0000-0000-0000-000000000000',
    sourceIdentity: `synapse-${MOCK_USER_SIGNED_USER_ID}`,
    sessionArn: `arn:aws:sts::000000000000:assumed-role/synapse-user-data/u${MOCK_USER_SIGNED_USER_ID}-p${MOCK_USER_SIGNED_PROJECT_ID}`,
  }
}

export function getIdentityBrokerHandlers(brokerUrl = MOCK_BROKER_URL) {
  return [
    http.get(`${brokerUrl}/config`, () =>
      HttpResponse.json(mockIdentityBrokerConfig),
    ),
    http.post(`${brokerUrl}/credentials`, async ({ request }) => {
      const body = (await request.json()) as {
        permission: 'read_only' | 'read_write'
      }
      return HttpResponse.json(mockBrokerCredentials(body.permission))
    }),
  ]
}

export const MOCK_DIRECT_LOGIN_CLIENT_ID = 'synapse-web'

/** The broker's config where Synapse's sign-in site signs people in to the login service with their password */
export const mockIdentityBrokerConfigWithDirectLogin: IdentityBrokerConfig = {
  ...mockIdentityBrokerConfig,
  directLoginClientId: MOCK_DIRECT_LOGIN_CLIENT_ID,
}

/** A user of the mock login service; fake credentials only */
export const MOCK_LOGIN_SERVICE_USER = {
  username: 'alice',
  password: 'fake-password',
  email: 'alice@example.org',
}

function base64UrlJson(value: unknown) {
  return base64UrlEncode(new TextEncoder().encode(JSON.stringify(value)))
}

/** A JWT-shaped ID token with the given claims and no real signature */
export function mockIdToken(claims: Record<string, unknown>) {
  return `${base64UrlJson({ alg: 'none', typ: 'JWT' })}.${base64UrlJson({
    iss: MOCK_LOGIN_ISSUER,
    aud: MOCK_DIRECT_LOGIN_CLIENT_ID,
    ...claims,
  })}.fake-signature`
}

export type MockDirectLoginOptions = {
  brokerUrl?: string
  emailVerified?: boolean
  /** Called with each request's form parameters */
  onTokenRequest?: (params: URLSearchParams) => void
}

/**
 * The broker's config with a direct-login client, and the login service's token endpoint: the password grant for
 * {@link MOCK_LOGIN_SERVICE_USER} (`invalid_grant` for anyone else), and the refresh grant.
 */
export function getLoginServiceDirectLoginHandlers(
  options: MockDirectLoginOptions = {},
) {
  const {
    brokerUrl = MOCK_BROKER_URL,
    emailVerified = true,
    onTokenRequest,
  } = options
  const config = mockIdentityBrokerConfigWithDirectLogin
  return [
    http.get(`${brokerUrl}/config`, () => HttpResponse.json(config)),
    http.post(config.tokenEndpoint, async ({ request }) => {
      const params = new URLSearchParams(await request.text())
      onTokenRequest?.(params)
      const grant = params.get('grant_type')
      const user = MOCK_LOGIN_SERVICE_USER
      if (
        grant === 'password' &&
        (params.get('username') !== user.username ||
          params.get('password') !== user.password)
      ) {
        return HttpResponse.json(
          {
            error: 'invalid_grant',
            error_description: 'Invalid user credentials',
          },
          { status: 401 },
        )
      }
      if (grant !== 'password' && grant !== 'refresh_token') {
        return HttpResponse.json(
          { error: 'unsupported_grant_type' },
          { status: 400 },
        )
      }
      return HttpResponse.json({
        access_token: `${grant}-access-token`,
        expires_in: 900,
        refresh_token: `${grant}-refresh-token`,
        refresh_expires_in: 36000,
        token_type: 'Bearer',
        id_token: mockIdToken({
          sub: 'login-service-subject',
          email: user.email,
          email_verified: emailVerified,
        }),
      })
    }),
  ]
}
