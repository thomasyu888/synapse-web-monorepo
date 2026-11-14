import {
  UploadType,
  type UserSignedS3UploadDestination,
} from '@sage-bionetworks/synapse-types'
import { http, HttpResponse } from 'msw'
import {
  BrokerCredentials,
  IdentityBrokerConfig,
} from '@/utils/identityBroker/IdentityBrokerClient'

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
