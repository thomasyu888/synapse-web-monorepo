import { ProgressCallback } from '@/synapse-client/index'
import { PutObjectCommandInput, S3 } from '@aws-sdk/client-s3'
import { Upload } from '@aws-sdk/lib-storage'

const DEFAULT_REGION = 'us-east-1'

/** Server-side encryption with a KMS key, bound to an encryption context. */
export type SseKmsOptions = {
  kmsKeyArn: string
  encryptionContext: Record<string, string>
}

export type UploadToS3Params = {
  blob: Blob
  fileKey: string
  /** undefined means AWS's own endpoint for the region */
  endpoint: string | undefined
  accessKey: string
  secretKey: string
  /** Set when the credentials are temporary (STS) credentials */
  sessionToken?: string
  region?: string
  bucketName: string
  contentType: string
  sseKms?: SseKmsOptions
  abortController?: AbortController
  progressCallback?: (progress: ProgressCallback) => void
}

/**
 * S3 wants `x-amz-server-side-encryption-context` as base64 of the context's UTF-8 JSON.
 */
export function encodeEncryptionContext(
  encryptionContext: Record<string, string>,
): string {
  const bytes = new TextEncoder().encode(JSON.stringify(encryptionContext))
  let binary = ''
  bytes.forEach(byte => {
    binary += String.fromCharCode(byte)
  })
  return btoa(binary)
}

export function createS3Client(
  endpoint: string | undefined,
  accessKey: string,
  secretKey: string,
  sessionToken?: string,
  region: string = DEFAULT_REGION,
) {
  return new S3({
    endpoint,
    region,
    credentials: {
      accessKeyId: accessKey,
      secretAccessKey: secretKey,
      sessionToken,
    },
    forcePathStyle: true,
  })
}

/**
 * Directly (from the client runtime, e.g. browser) uploads a file to an
 * S3-compatible storage service.
 */
export async function uploadToS3({
  blob,
  fileKey,
  endpoint,
  accessKey,
  secretKey,
  sessionToken,
  region,
  bucketName,
  contentType,
  sseKms,
  abortController,
  progressCallback,
}: UploadToS3Params) {
  const s3Client = createS3Client(
    endpoint,
    accessKey,
    secretKey,
    sessionToken,
    region,
  )

  const params: PutObjectCommandInput = {
    Bucket: bucketName,
    Key: fileKey,
    ContentType: contentType,
    Body: blob,
  }
  if (sseKms) {
    params.ServerSideEncryption = 'aws:kms'
    params.SSEKMSKeyId = sseKms.kmsKeyArn
    params.SSEKMSEncryptionContext = encodeEncryptionContext(
      sseKms.encryptionContext,
    )
  }

  const upload = new Upload({
    client: s3Client,
    params,
    abortController,
    leavePartsOnError: true,
  })

  upload.on('httpUploadProgress', progress => {
    if (progressCallback) {
      progressCallback({
        value: progress.loaded || 0,
        total: progress.total || 1,
      })
    }
  })

  await upload.done()
}
