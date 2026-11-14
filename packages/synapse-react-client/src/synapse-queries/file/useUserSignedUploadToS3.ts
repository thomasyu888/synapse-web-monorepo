import { calculateMd5 } from '@/synapse-client/SynapseClient'
import { useSynapseContext } from '@/utils/context/SynapseContext'
import {
  getUserSignedEncryptionContext,
  getUserSignedS3Credentials,
} from '@/utils/identityBroker/UserSignedS3'
import { S3FileHandle } from '@sage-bionetworks/synapse-client'
import type { UserSignedS3UploadDestination } from '@sage-bionetworks/synapse-types'
import { useMutation, UseMutationOptions } from '@tanstack/react-query'
import { FileUploadArgs } from './FileUploadArgs'
import { uploadToS3 } from './UploadToS3'

export type UseUserSignedUploadToS3Args = FileUploadArgs & {
  readonly uploadDestination: UserSignedS3UploadDestination
  /** The container the file goes in, or the FileEntity that gets a new version: the broker checks upload access on it */
  readonly entityId: string
}

export function getUserSignedFileKey(keyPrefix: string, fileName: string) {
  const prefix = keyPrefix.endsWith('/') ? keyPrefix : `${keyPrefix}/`
  return `${prefix}${crypto.randomUUID()}/${fileName}`
}

/**
 * Mutation that uploads a file to user-signed S3 storage under the user's own AWS identity, and registers it with
 * Synapse as an S3FileHandle.
 *
 * The browser gets read_write credentials for the entity from the identity broker (signing in to the login service if
 * needed) and signs the upload itself, encrypted with the project's KMS key. Synapse only checks that the object exists.
 */
export function useUserSignedUploadToS3(
  options?: UseMutationOptions<
    S3FileHandle,
    unknown,
    UseUserSignedUploadToS3Args
  >,
) {
  const { accessToken, synapseClient } = useSynapseContext()
  return useMutation({
    ...options,
    mutationFn: async (args: UseUserSignedUploadToS3Args) => {
      const {
        uploadDestination,
        entityId,
        fileName,
        contentType,
        blob,
        progressCallback,
        storageLocationId,
        onMd5Computed,
        abortController,
      } = args

      // Sign in first: a sign-in popup is only allowed close to the user's click.
      const credentials = await getUserSignedS3Credentials(
        uploadDestination.brokerUrl,
        accessToken,
        { entityId, permission: 'read_write' },
      )

      const md5 = await calculateMd5(blob)
      if (onMd5Computed) {
        onMd5Computed()
      }

      const fileKey = getUserSignedFileKey(
        uploadDestination.keyPrefix,
        fileName,
      )
      if (
        credentials.writePrefix &&
        !fileKey.startsWith(credentials.writePrefix)
      ) {
        throw new Error(
          `Synapse's key prefix ${uploadDestination.keyPrefix} is outside the prefix the identity broker allows you to write, ${credentials.writePrefix}`,
        )
      }

      await uploadToS3({
        blob,
        fileKey,
        endpoint: credentials.endpointUrl ?? uploadDestination.endpointUrl,
        accessKey: credentials.accessKeyId,
        secretKey: credentials.secretAccessKey,
        sessionToken: credentials.sessionToken,
        region: credentials.region,
        bucketName: uploadDestination.bucket,
        contentType,
        sseKms: {
          kmsKeyArn: credentials.kmsKeyArn,
          encryptionContext: getUserSignedEncryptionContext(
            credentials.projectId,
          ),
        },
        abortController,
        progressCallback,
      })

      return synapseClient.fileServicesClient.postFileV1ExternalFileHandleS3({
        s3FileHandle: {
          concreteType: 'org.sagebionetworks.repo.model.file.S3FileHandle',
          bucketName: uploadDestination.bucket,
          key: fileKey,
          storageLocationId,
          fileName,
          contentType,
          contentMd5: md5,
          contentSize: blob.size,
        },
      })
    },
  })
}
