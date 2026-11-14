import { MOCK_ACCESS_TOKEN } from '@/mocks/MockSynapseContext'
import { server } from '@/mocks/msw/server'
import { FILE_HANDLE_BATCH } from '@/utils/APIConstants'
import { BackendDestinationEnum, getEndpoint } from '@/utils/functions'
import { FileHandleAssociateType } from '@sage-bionetworks/synapse-types'
import { http, HttpResponse } from 'msw'
import { downloadUserSignedFile } from './downloadUserSignedFile'

const backendOrigin = getEndpoint(BackendDestinationEnum.REPO_ENDPOINT)

const fileHandleAssociation = {
  associateObjectId: 'syn9600010',
  associateObjectType: FileHandleAssociateType.FileEntity,
  fileHandleId: '880001',
}

describe('downloadUserSignedFile', () => {

  it('resolves false for a non-FileEntity association', async () => {
    await expect(
      downloadUserSignedFile({
        fileHandleAssociation: {
          ...fileHandleAssociation,
          associateObjectType: FileHandleAssociateType.WikiAttachment,
        },
        accessToken: MOCK_ACCESS_TOKEN,
      }),
    ).resolves.toBe(false)
  })

  it('resolves false, so the ordinary download path runs, when the file handle lookup fails', async () => {
    server.use(
      http.post(`${backendOrigin}${FILE_HANDLE_BATCH}`, () =>
        HttpResponse.json({ reason: 'unavailable' }, { status: 503 }),
      ),
    )
    await expect(
      downloadUserSignedFile({
        fileHandleAssociation,
        accessToken: MOCK_ACCESS_TOKEN,
      }),
    ).resolves.toBe(false)
  })
})
