import { createS3Client } from './UploadToS3'

export type DownloadFromS3Args = {
  endpoint: string | undefined
  accessKey: string
  secretKey: string
  sessionToken?: string
  region?: string
  bucketName: string
  fileKey: string
}

/**
 * Reads an object from an S3-compatible service with a GetObject request that the browser signs itself.
 * The whole object is held in memory.
 */
export async function downloadFromS3(args: DownloadFromS3Args): Promise<Blob> {
  const {
    endpoint,
    accessKey,
    secretKey,
    sessionToken,
    region,
    bucketName,
    fileKey,
  } = args
  const s3Client = createS3Client(
    endpoint,
    accessKey,
    secretKey,
    sessionToken,
    region,
  )
  const response = await s3Client.getObject({
    Bucket: bucketName,
    Key: fileKey,
  })
  if (!response.Body) {
    throw new Error(`S3 returned no content for s3://${bucketName}/${fileKey}`)
  }
  const bytes = await response.Body.transformToByteArray()
  return new Blob([bytes as BlobPart], {
    type: response.ContentType ?? 'application/octet-stream',
  })
}

/**
 * Hands a Blob to the browser as a file download.
 */
export function saveBlobAsFile(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = fileName
  anchor.rel = 'noopener'
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  // Give the browser time to start reading the Blob before it is released.
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}
