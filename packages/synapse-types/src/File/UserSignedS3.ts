import type { BaseKeyUploadDestination, UploadType } from './UploadDestination'

/*
 * Type-only on purpose: the Synapse web client builds with the published synapse-types, so anything with a runtime
 * value (an enum or a const) here would be missing there. Runtime helpers live in synapse-react-client
 * (utils/identityBroker/UserSignedS3.ts).
 */

export type USER_SIGNED_S3_STORAGE_LOCATION_SETTING_CONCRETE_TYPE =
  'org.sagebionetworks.repo.model.project.UserSignedS3StorageLocationSetting'

export type USER_SIGNED_S3_UPLOAD_DESTINATION_CONCRETE_TYPE =
  'org.sagebionetworks.repo.model.file.UserSignedS3UploadDestination'

/**
 * A storage location whose objects are written and read only under the user's own AWS identity. Clients get temporary
 * credentials from the identity broker at `brokerUrl` and sign S3 requests themselves; Synapse never presigns them.
 *
 * Exactly one of `bucketNamePattern` (one bucket per project, which the broker creates; objects under `{userId}/`) and
 * `bucket` (one bucket, such as a partner's, for every project; objects under `{baseKey/}{projectId}/{userId}/`).
 *
 * Implements BaseKeyStorageLocationSetting; `uploadType` is S3.
 */
export interface UserSignedS3StorageLocationSetting {
  concreteType: USER_SIGNED_S3_STORAGE_LOCATION_SETTING_CONCRETE_TYPE
  storageLocationId?: number
  uploadType: UploadType
  banner?: string
  description?: string
  etag?: string
  createdOn?: string
  createdBy?: number
  /* one bucket for every project, such as a partner's */
  bucket?: string
  /* one bucket per project: the name with {projectId} for the project's numeric id, e.g. synapse-prod-project-{projectId} */
  bucketNamePattern?: string
  /* the optional base key, which acts as a prefix or a base folder (not with bucketNamePattern) */
  baseKey?: string
  /* the identity broker's base URL, as clients reach it */
  brokerUrl: string
  /* the S3 endpoint for clients (optional) */
  endpointUrl?: string
  /* a partner's own role, its external ID and KMS key (optional) */
  roleArn?: string
  externalId?: string
  kmsKeyArn?: string
}

/**
 * The upload destination of a UserSignedS3StorageLocationSetting. `bucket` is the project's own bucket when the storage
 * location has a `bucketNamePattern`, which is then copied here. Synapse computes `keyPrefix` for the caller as
 * `{callerUserId}/` in a project's own bucket, else `{baseKey/}{projectId}/{callerUserId}/`; clients append
 * `{uuid}/{fileName}`.
 */
export interface UserSignedS3UploadDestination extends BaseKeyUploadDestination {
  concreteType: USER_SIGNED_S3_UPLOAD_DESTINATION_CONCRETE_TYPE
  bucket: string
  bucketNamePattern?: string
  brokerUrl: string
  endpointUrl?: string
  keyPrefix: string
}
