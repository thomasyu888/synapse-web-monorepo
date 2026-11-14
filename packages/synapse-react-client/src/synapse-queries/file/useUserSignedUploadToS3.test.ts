import {
  MOCK_ACCESS_TOKEN,
  MOCK_CONTEXT_VALUE,
} from '@/mocks/MockSynapseContext'
import {
  getIdentityBrokerHandlers,
  MOCK_BROKER_URL,
  MOCK_LOGIN_ACCESS_TOKEN,
  mockBrokerCredentials,
  mockIdentityBrokerConfig,
  mockUserSignedS3UploadDestination,
} from '@/mocks/msw/handlers/identityBrokerHandlers'
import { server } from '@/mocks/msw/server'
import {
  answerSilentSignIns,
  loginServiceAnswer,
} from '@/testutils/IdentityBrokerTestUtils'
import { createWrapper } from '@/testutils/TestingLibraryUtils'
import { clearIdentityBrokerConfigCache } from '@/utils/identityBroker/IdentityBrokerClient'
import { IDENTITY_BROKER_TOKENS_STORAGE_KEY_PREFIX } from '@/utils/identityBroker/IdentityBrokerLogin'
import { S3FileHandle } from '@sage-bionetworks/synapse-client'
import { act, renderHook } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { encodeEncryptionContext, uploadToS3 } from './UploadToS3'
import { useUserSignedUploadToS3 } from './useUserSignedUploadToS3'

vi.mock('./UploadToS3', async importOriginal => ({
  ...(await importOriginal<typeof import('./UploadToS3')>()),
  uploadToS3: vi.fn().mockResolvedValue(undefined),
}))
const mockUploadToS3 = vi.mocked(uploadToS3)

const createS3FileHandleSpy = vi.spyOn(
  MOCK_CONTEXT_VALUE.synapseClient.fileServicesClient,
  'postFileV1ExternalFileHandleS3',
)

const FOLDER_ID = 'syn9600002'
const blob = new Blob(['some file contents'], { type: 'text/plain' })
const fileName = 'data.txt'

function signInToLoginService() {
  sessionStorage.setItem(
    `${IDENTITY_BROKER_TOKENS_STORAGE_KEY_PREFIX}${mockIdentityBrokerConfig.issuer}|${mockIdentityBrokerConfig.webClientId}`,
    JSON.stringify({
      accessToken: MOCK_LOGIN_ACCESS_TOKEN,
      expiresAt: Date.now() + 600_000,
    }),
  )
}

function upload() {
  const { result } = renderHook(() => useUserSignedUploadToS3(), {
    wrapper: createWrapper(),
  })
  return act(() =>
    result.current.mutateAsync({
      uploadDestination: mockUserSignedS3UploadDestination,
      entityId: FOLDER_ID,
      fileName,
      blob,
      contentType: 'text/plain',
      storageLocationId: mockUserSignedS3UploadDestination.storageLocationId,
      abortController: new AbortController(),
      progressCallback: vi.fn(),
    }),
  )
}

describe('useUserSignedUploadToS3', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    sessionStorage.clear()
    clearIdentityBrokerConfigCache()
    server.use(...getIdentityBrokerHandlers())
    signInToLoginService()
    createS3FileHandleSpy.mockImplementation(({ s3FileHandle }) =>
      Promise.resolve({ ...s3FileHandle, id: '777' } as S3FileHandle),
    )
  })

  it('uploads with the broker credentials and SSE-KMS, then registers an S3FileHandle', async () => {
    let brokerRequest: { headers: Headers; body: unknown } | undefined
    server.use(
      http.post(`${MOCK_BROKER_URL}/credentials`, async ({ request }) => {
        brokerRequest = { headers: request.headers, body: await request.json() }
        return HttpResponse.json(mockBrokerCredentials('read_write'))
      }),
    )

    const fileHandle = await upload()

    expect(brokerRequest!.body).toEqual({
      entityId: FOLDER_ID,
      permission: 'read_write',
    })
    expect(brokerRequest!.headers.get('Authorization')).toBe(
      `Bearer ${MOCK_LOGIN_ACCESS_TOKEN}`,
    )
    expect(brokerRequest!.headers.get('X-Synapse-Authorization')).toBe(
      `Bearer ${MOCK_ACCESS_TOKEN}`,
    )

    const credentials = mockBrokerCredentials('read_write')
    expect(mockUploadToS3).toHaveBeenCalledTimes(1)
    const {
      blob: uploadedBlob,
      fileKey,
      endpoint,
      accessKey,
      secretKey,
      bucketName,
      sessionToken,
      region,
      sseKms,
    } = mockUploadToS3.mock.calls[0][0]
    expect(uploadedBlob).toBe(blob)
    expect(fileKey).toMatch(
      new RegExp(
        `^${mockUserSignedS3UploadDestination.keyPrefix}[0-9a-f-]{36}/${fileName}$`,
      ),
    )
    expect(endpoint).toBe(credentials.endpointUrl)
    expect(accessKey).toBe(credentials.accessKeyId)
    expect(secretKey).toBe(credentials.secretAccessKey)
    expect(bucketName).toBe(mockUserSignedS3UploadDestination.bucket)
    expect({ sessionToken, region, sseKms }).toEqual({
      sessionToken: credentials.sessionToken,
      region: 'us-east-1',
      sseKms: {
        kmsKeyArn: credentials.kmsKeyArn,
        encryptionContext: { synapseProjectId: credentials.projectId },
      },
    })

    expect(createS3FileHandleSpy).toHaveBeenCalledWith({
      s3FileHandle: {
        concreteType: 'org.sagebionetworks.repo.model.file.S3FileHandle',
        bucketName: mockUserSignedS3UploadDestination.bucket,
        key: fileKey,
        storageLocationId: mockUserSignedS3UploadDestination.storageLocationId,
        fileName,
        contentType: 'text/plain',
        contentMd5: expect.stringMatching(/^[0-9a-f]{32}$/),
        contentSize: blob.size,
      },
    })
    expect(fileHandle.id).toBe('777')
  })

  it('neither uploads nor registers a file when the broker refuses', async () => {
    server.use(
      http.post(`${MOCK_BROKER_URL}/credentials`, () =>
        HttpResponse.json(
          { code: 'PERMISSION_DENIED', reason: 'no upload' },
          { status: 403 },
        ),
      ),
    )
    await expect(upload()).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    })
    expect(mockUploadToS3).not.toHaveBeenCalled()
    expect(createS3FileHandleSpy).not.toHaveBeenCalled()
  })

  it('signs in again once when the broker rejects the login token', async () => {
    sessionStorage.clear()
    sessionStorage.setItem(
      `${IDENTITY_BROKER_TOKENS_STORAGE_KEY_PREFIX}${mockIdentityBrokerConfig.issuer}|${mockIdentityBrokerConfig.webClientId}`,
      JSON.stringify({
        accessToken: 'revoked',
        refreshToken: 'refresh',
        expiresAt: Date.now() + 600_000,
      }),
    )
    // After the stored token is discarded, the second sign-in is silent: the user's session at the login service.
    server.use(
      http.post(`${MOCK_BROKER_URL}/credentials`, ({ request }) =>
        request.headers.get('Authorization') === 'Bearer revoked'
          ? HttpResponse.json({ code: 'BAD_TOKEN' }, { status: 401 })
          : HttpResponse.json(mockBrokerCredentials('read_write')),
      ),
      http.post(mockIdentityBrokerConfig.tokenEndpoint, () =>
        HttpResponse.json({ access_token: 'fresh', expires_in: 300 }),
      ),
    )
    const frames = answerSilentSignIns(r =>
      loginServiceAnswer(r, { code: 'c' }),
    )

    await upload()
    expect(mockUploadToS3).toHaveBeenCalledTimes(1)
    expect(frames.frames).toHaveLength(1)
    expect(window.open).not.toHaveBeenCalled()
    frames.restore()
  })

  it('signs in again once when the login token is for someone other than the Synapse user', async () => {
    // As when another user signed in to Synapse (through the login service) since this tab got its login token.
    server.use(
      http.post(`${MOCK_BROKER_URL}/credentials`, ({ request }) =>
        request.headers.get('Authorization') ===
        `Bearer ${MOCK_LOGIN_ACCESS_TOKEN}`
          ? HttpResponse.json(
              { code: 'SYNAPSE_USER_MISMATCH', reason: 'not the same user' },
              { status: 403 },
            )
          : HttpResponse.json(mockBrokerCredentials('read_write')),
      ),
      http.post(mockIdentityBrokerConfig.tokenEndpoint, () =>
        HttpResponse.json({ access_token: 'current-user', expires_in: 300 }),
      ),
    )
    const frames = answerSilentSignIns(r =>
      loginServiceAnswer(r, { code: 'c' }),
    )

    await upload()
    expect(mockUploadToS3).toHaveBeenCalledTimes(1)
    frames.restore()
  })
})

describe('encodeEncryptionContext', () => {
  it('base64-encodes the JSON context', () => {
    expect(
      JSON.parse(atob(encodeEncryptionContext({ synapseProjectId: '123' }))),
    ).toEqual({ synapseProjectId: '123' })
  })
})
