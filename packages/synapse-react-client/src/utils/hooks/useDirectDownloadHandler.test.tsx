import { displayToast } from '@/components/ToastMessage/ToastMessage'
import { MOCK_ACCESS_TOKEN } from '@/mocks/MockSynapseContext'
import {
  getIdentityBrokerHandlers,
  MOCK_BROKER_URL,
  MOCK_LOGIN_ACCESS_TOKEN,
  MOCK_USER_SIGNED_BUCKET,
  MOCK_USER_SIGNED_STORAGE_LOCATION_ID,
  mockBrokerCredentials,
  mockIdentityBrokerConfig,
  mockUserSignedS3UploadDestination,
} from '@/mocks/msw/handlers/identityBrokerHandlers'
import { server } from '@/mocks/msw/server'
import {
  downloadFromS3,
  saveBlobAsFile,
} from '@/synapse-queries/file/DownloadFromS3'
import { createWrapper } from '@/testutils/TestingLibraryUtils'
import { FILE_HANDLE_BATCH } from '@/utils/APIConstants'
import { BackendDestinationEnum, getEndpoint } from '@/utils/functions'
import { clearIdentityBrokerConfigCache } from '@/utils/identityBroker/IdentityBrokerClient'
import { IDENTITY_BROKER_TOKENS_STORAGE_KEY_PREFIX } from '@/utils/identityBroker/IdentityBrokerLogin'
import {
  BatchFileRequest,
  FileHandleAssociateType,
  S3FileHandle,
} from '@sage-bionetworks/synapse-types'
import { act, renderHook } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { useDirectDownloadHandler } from './useDirectDownloadHandler'

vi.mock('@/synapse-queries/file/DownloadFromS3', () => ({
  downloadFromS3: vi.fn(),
  saveBlobAsFile: vi.fn(),
}))
vi.mock('@/components/ToastMessage/ToastMessage', async importOriginal => ({
  ...(await importOriginal<
    typeof import('@/components/ToastMessage/ToastMessage')
  >()),
  displayToast: vi.fn(),
}))

const mockDownloadFromS3 = vi.mocked(downloadFromS3)
const mockSaveBlobAsFile = vi.mocked(saveBlobAsFile)
const mockDisplayToast = vi.mocked(displayToast)

const backendOrigin = getEndpoint(BackendDestinationEnum.REPO_ENDPOINT)
const FILE_ENTITY_ID = 'syn9600010'
const FOLDER_ID = 'syn9600002'
const FILE_HANDLE_ID = '880001'
const downloadedBlob = new Blob(['secret data'])

const userSignedFileHandle: S3FileHandle = {
  id: FILE_HANDLE_ID,
  etag: 'etag',
  createdBy: '3350396',
  createdOn: '2026-11-13T00:00:00.000Z',
  modifiedOn: '2026-11-13T00:00:00.000Z',
  concreteType: 'org.sagebionetworks.repo.model.file.S3FileHandle',
  contentType: 'text/plain',
  contentMd5: '0123456789abcdef0123456789abcdef',
  fileName: 'results.csv',
  storageLocationId: MOCK_USER_SIGNED_STORAGE_LOCATION_ID,
  contentSize: 11,
  status: 'AVAILABLE',
  bucketName: MOCK_USER_SIGNED_BUCKET,
  key: '9600001/3350396/1b4e28ba-2fa1-11d2-883f-0016d3cca427/results.csv',
  isPreview: false,
}

const downloadArgs = {
  fileHandleId: FILE_HANDLE_ID,
  associatedObjectId: FILE_ENTITY_ID,
  associatedObjectType: FileHandleAssociateType.FileEntity,
}

function useSynapseHandlers(
  answerPresignRequest: () => Response | Promise<Response>,
) {
  server.use(
    http.post<never, BatchFileRequest>(
      `${backendOrigin}${FILE_HANDLE_BATCH}`,
      async ({ request }) => {
        const body = await request.json()
        if (body.includePreSignedURLs) {
          return answerPresignRequest()
        }
        return HttpResponse.json(
          {
            requestedFiles: [
              {
                fileHandleId: FILE_HANDLE_ID,
                fileHandle: userSignedFileHandle,
              },
            ],
          },
          { status: 201 },
        )
      },
    ),
    http.get(`${backendOrigin}/repo/v1/entity/${FILE_ENTITY_ID}`, () =>
      HttpResponse.json({
        id: FILE_ENTITY_ID,
        parentId: FOLDER_ID,
        name: 'results.csv',
        concreteType: 'org.sagebionetworks.repo.model.FileEntity',
        dataFileHandleId: FILE_HANDLE_ID,
      }),
    ),
    http.get(
      `${backendOrigin}/file/v1/entity/${FOLDER_ID}/uploadDestination/${MOCK_USER_SIGNED_STORAGE_LOCATION_ID}`,
      () => HttpResponse.json(mockUserSignedS3UploadDestination),
    ),
  )
}

async function download() {
  const { result } = renderHook(() => useDirectDownloadHandler(), {
    wrapper: createWrapper(),
  })
  await act(() => result.current.downloadFile(downloadArgs))
}

describe('useDirectDownloadHandler', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    sessionStorage.clear()
    clearIdentityBrokerConfigCache()
    server.use(...getIdentityBrokerHandlers())
    sessionStorage.setItem(
      `${IDENTITY_BROKER_TOKENS_STORAGE_KEY_PREFIX}${mockIdentityBrokerConfig.issuer}|${mockIdentityBrokerConfig.webClientId}`,
      JSON.stringify({
        accessToken: MOCK_LOGIN_ACCESS_TOKEN,
        expiresAt: Date.now() + 600_000,
      }),
    )
    mockDownloadFromS3.mockResolvedValue(downloadedBlob)
  })

  it('opens the presigned URL of a file in Synapse-managed storage', async () => {
    const onBrokerCall = vi.fn()
    server.use(
      http.post(`${MOCK_BROKER_URL}/credentials`, () => {
        onBrokerCall()
        return HttpResponse.json({}, { status: 500 })
      }),
    )
    useSynapseHandlers(() =>
      HttpResponse.json(
        {
          requestedFiles: [
            {
              fileHandleId: FILE_HANDLE_ID,
              preSignedURL: 'http://s3.test/presigned',
            },
          ],
        },
        { status: 201 },
      ),
    )

    await download()

    expect(window.open).toHaveBeenCalledWith('http://s3.test/presigned')
    expect(onBrokerCall).not.toHaveBeenCalled()
    expect(mockDownloadFromS3).not.toHaveBeenCalled()
  })

  it('signs the GetObject itself when Synapse answers USER_SIGNED_STORAGE for the file', async () => {
    let brokerRequest: { headers: Headers; body: unknown } | undefined
    server.use(
      http.post(`${MOCK_BROKER_URL}/credentials`, async ({ request }) => {
        brokerRequest = { headers: request.headers, body: await request.json() }
        return HttpResponse.json(mockBrokerCredentials('read_only'))
      }),
    )
    useSynapseHandlers(() =>
      HttpResponse.json(
        {
          requestedFiles: [
            {
              fileHandleId: FILE_HANDLE_ID,
              fileHandle: userSignedFileHandle,
              failureCode: 'USER_SIGNED_STORAGE',
            },
          ],
        },
        { status: 201 },
      ),
    )

    await download()

    expect(brokerRequest!.body).toEqual({
      entityId: FILE_ENTITY_ID,
      permission: 'read_only',
    })
    expect(brokerRequest!.headers.get('X-Synapse-Authorization')).toBe(
      `Bearer ${MOCK_ACCESS_TOKEN}`,
    )
    const credentials = mockBrokerCredentials('read_only')
    expect(mockDownloadFromS3).toHaveBeenCalledWith({
      endpoint: credentials.endpointUrl,
      accessKey: credentials.accessKeyId,
      secretKey: credentials.secretAccessKey,
      sessionToken: credentials.sessionToken,
      region: credentials.region,
      bucketName: userSignedFileHandle.bucketName,
      fileKey: userSignedFileHandle.key,
    })
    expect(mockSaveBlobAsFile).toHaveBeenCalledWith(
      downloadedBlob,
      'results.csv',
    )
    expect(window.open).not.toHaveBeenCalled()
  })

  it("uses the broker named in Synapse's refusal when the storage location cannot be read", async () => {
    useSynapseHandlers(() =>
      HttpResponse.json(
        {
          reason: `USER_SIGNED_STORAGE: request credentials from ${MOCK_BROKER_URL}`,
        },
        { status: 400 },
      ),
    )
    server.use(
      http.get(
        `${backendOrigin}/file/v1/entity/${FOLDER_ID}/uploadDestination/${MOCK_USER_SIGNED_STORAGE_LOCATION_ID}`,
        () => HttpResponse.json({ reason: 'not found' }, { status: 404 }),
      ),
    )

    await download()

    expect(mockDownloadFromS3).toHaveBeenCalledWith(
      expect.objectContaining({
        bucketName: userSignedFileHandle.bucketName,
        fileKey: userSignedFileHandle.key,
        sessionToken: mockBrokerCredentials('read_only').sessionToken,
      }),
    )
    expect(mockSaveBlobAsFile).toHaveBeenCalledWith(
      downloadedBlob,
      'results.csv',
    )
  })

  it("uses the broker named in the batch result's failureReason", async () => {
    useSynapseHandlers(() =>
      HttpResponse.json(
        {
          requestedFiles: [
            {
              fileHandleId: FILE_HANDLE_ID,
              fileHandle: userSignedFileHandle,
              failureCode: 'USER_SIGNED_STORAGE',
              failureReason: `USER_SIGNED_STORAGE: request credentials from ${MOCK_BROKER_URL}`,
            },
          ],
        },
        { status: 201 },
      ),
    )
    server.use(
      http.get(`${backendOrigin}/repo/v1/entity/${FILE_ENTITY_ID}`, () =>
        HttpResponse.json({ reason: 'unavailable' }, { status: 503 }),
      ),
    )

    await download()

    expect(mockSaveBlobAsFile).toHaveBeenCalledWith(
      downloadedBlob,
      'results.csv',
    )
  })

  it("shows the broker's refusal and downloads nothing", async () => {
    server.use(
      http.post(`${MOCK_BROKER_URL}/credentials`, () =>
        HttpResponse.json(
          { code: 'PERMISSION_DENIED', reason: 'canDownload is false' },
          { status: 403 },
        ),
      ),
    )
    useSynapseHandlers(() =>
      HttpResponse.json(
        {
          requestedFiles: [
            {
              fileHandleId: FILE_HANDLE_ID,
              fileHandle: userSignedFileHandle,
              failureCode: 'USER_SIGNED_STORAGE',
            },
          ],
        },
        { status: 201 },
      ),
    )

    await download()

    expect(mockDownloadFromS3).not.toHaveBeenCalled()
    expect(mockDisplayToast).toHaveBeenCalledWith(
      'Synapse does not allow you this access to the file.',
      'danger',
      { title: 'Download failed' },
    )
  })
})
