import {
  getEntity,
  getFiles,
  getUploadDestinationForStorageLocation,
} from '@/synapse-client/SynapseClient'
import {
  downloadFromS3,
  saveBlobAsFile,
} from '@/synapse-queries/file/DownloadFromS3'
import {
  FileEntity,
  FileHandle,
  FileHandleAssociateType,
  FileHandleAssociation,
  S3FileHandle,
  S3_FILE_HANDLE_CONCRETE_TYPE_VALUE,
} from '@sage-bionetworks/synapse-types'
import {
  getBrokerUrlFromRefusal,
  getUserSignedS3Credentials,
  instanceOfUserSignedS3UploadDestination,
} from './UserSignedS3'

export type UserSignedStorage = {
  brokerUrl: string
  endpointUrl?: string
}

function isS3FileHandle(
  fileHandle: FileHandle | undefined,
): fileHandle is S3FileHandle {
  return fileHandle?.concreteType === S3_FILE_HANDLE_CONCRETE_TYPE_VALUE
}

/**
 * Finds whether a FileEntity's file is in user-signed storage, from the upload destination of its storage location.
 * @returns undefined if it is not
 */
export async function getUserSignedStorageForFileEntity(
  fileEntityId: string,
  fileHandle: FileHandle,
  accessToken: string | undefined,
): Promise<UserSignedStorage | undefined> {
  if (!isS3FileHandle(fileHandle) || fileHandle.storageLocationId == null) {
    return undefined
  }
  const entity = await getEntity<FileEntity>(accessToken, fileEntityId)
  if (!entity.parentId) {
    return undefined
  }
  const uploadDestination = await getUploadDestinationForStorageLocation(
    entity.parentId,
    fileHandle.storageLocationId,
    accessToken,
  )
  return instanceOfUserSignedS3UploadDestination(uploadDestination)
    ? {
        brokerUrl: uploadDestination.brokerUrl,
        endpointUrl: uploadDestination.endpointUrl,
      }
    : undefined
}

export type DownloadUserSignedFileArgs = {
  fileHandleAssociation: FileHandleAssociation
  accessToken: string | undefined
  /** The file handle, if the caller already has it */
  fileHandle?: FileHandle
  /** Synapse's refusal to presign the file, which names the broker */
  refusalReason?: string
}

/**
 * Downloads a file in user-signed storage: gets read_only credentials for the FileEntity from the identity broker,
 * signs the GetObject in the browser, and saves the object as the file handle's file name.
 * @returns false if the file is not in user-signed storage
 */
export async function downloadUserSignedFile(
  args: DownloadUserSignedFileArgs,
): Promise<boolean> {
  const { fileHandleAssociation, accessToken, refusalReason } = args
  if (
    fileHandleAssociation.associateObjectType !==
    FileHandleAssociateType.FileEntity
  ) {
    return false
  }
  const fileEntityId = fileHandleAssociation.associateObjectId

  let fileHandle = args.fileHandle
  if (!fileHandle) {
    try {
      fileHandle = (
        await getFiles(
          {
            requestedFiles: [fileHandleAssociation],
            includeFileHandles: true,
            includePreSignedURLs: false,
            includePreviewPreSignedURLs: false,
          },
          accessToken,
        )
      ).requestedFiles[0]?.fileHandle
    } catch {
      // Not known to be user-signed: let the caller's ordinary download path handle (and report) it.
      return false
    }
  }
  if (!isS3FileHandle(fileHandle)) {
    return false
  }

  const brokerUrlFromRefusal = getBrokerUrlFromRefusal(refusalReason)
  let storage: UserSignedStorage | undefined
  try {
    storage = await getUserSignedStorageForFileEntity(
      fileEntityId,
      fileHandle,
      accessToken,
    )
  } catch {
    // Synapse's refusal already names the broker; the storage location would only add its endpoint.
    // Without a refusal the file is not known to be user-signed, so leave it to the ordinary download path.
    if (!brokerUrlFromRefusal) {
      return false
    }
  }
  const brokerUrl = storage?.brokerUrl ?? brokerUrlFromRefusal
  if (!brokerUrl) {
    return false
  }

  const credentials = await getUserSignedS3Credentials(brokerUrl, accessToken, {
    entityId: fileEntityId,
    permission: 'read_only',
  })
  const blob = await downloadFromS3({
    endpoint: credentials.endpointUrl ?? storage?.endpointUrl,
    accessKey: credentials.accessKeyId,
    secretKey: credentials.secretAccessKey,
    sessionToken: credentials.sessionToken,
    region: credentials.region,
    bucketName: fileHandle.bucketName,
    fileKey: fileHandle.key,
  })
  saveBlobAsFile(blob, fileHandle.fileName)
  return true
}
