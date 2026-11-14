import type {
  UserSignedS3StorageLocationSetting,
  UserSignedS3UploadDestination,
} from '@sage-bionetworks/synapse-types'
import {
  BrokerCredentials,
  BrokerCredentialsRequest,
  getIdentityBrokerConfig,
  isIdentityBrokerError,
  requestBrokerCredentials,
} from './IdentityBrokerClient'
import {
  clearLoginTokens,
  getLoginAccessToken,
  GetLoginAccessTokenOptions,
} from './IdentityBrokerLogin'

/*
 * Runtime values for the user-signed storage types. They live here rather than in synapse-types, which must stay
 * type-only for the Synapse web client.
 */
export const USER_SIGNED_S3_UPLOAD_DESTINATION_CONCRETE_TYPE_VALUE =
  'org.sagebionetworks.repo.model.file.UserSignedS3UploadDestination' satisfies UserSignedS3UploadDestination['concreteType']
export const USER_SIGNED_S3_STORAGE_LOCATION_SETTING_CONCRETE_TYPE_VALUE =
  'org.sagebionetworks.repo.model.project.UserSignedS3StorageLocationSetting' satisfies UserSignedS3StorageLocationSetting['concreteType']

/** Synapse's reason for refusing to presign a file in user-signed storage starts with this */
export const USER_SIGNED_STORAGE_REASON_PREFIX = 'USER_SIGNED_STORAGE'

type MaybeConcrete = { concreteType?: string } | null | undefined

export function instanceOfUserSignedS3UploadDestination(
  value: MaybeConcrete | object,
): value is UserSignedS3UploadDestination {
  return (
    (value as MaybeConcrete)?.concreteType ===
    USER_SIGNED_S3_UPLOAD_DESTINATION_CONCRETE_TYPE_VALUE
  )
}

/**
 * The value as a UserSignedS3UploadDestination, or undefined if it is another kind. Use this rather than the type
 * guard on values typed with the generated client's UploadDestination union, which does not list this type yet (so a
 * type guard would narrow them to `never`).
 */
export function asUserSignedS3UploadDestination(
  value: MaybeConcrete | object,
): UserSignedS3UploadDestination | undefined {
  return instanceOfUserSignedS3UploadDestination(value) ? value : undefined
}

export function instanceOfUserSignedS3StorageLocationSetting(
  value: MaybeConcrete | object,
): value is UserSignedS3StorageLocationSetting {
  return (
    (value as MaybeConcrete)?.concreteType ===
    USER_SIGNED_S3_STORAGE_LOCATION_SETTING_CONCRETE_TYPE_VALUE
  )
}

/**
 * True for Synapse's answer to a presigned-URL request for a file in user-signed storage, whether it came as a
 * 400 error (`reason`) or as a batch FileResult (`failureCode` USER_SIGNED_STORAGE, `failureReason`).
 */
export function isUserSignedStorageRefusal(errorOrFailure: unknown): boolean {
  if (typeof errorOrFailure === 'string') {
    return errorOrFailure.startsWith(USER_SIGNED_STORAGE_REASON_PREFIX)
  }
  if (errorOrFailure && typeof errorOrFailure === 'object') {
    const { reason, failureReason, failureCode } = errorOrFailure as Record<
      string,
      unknown
    >
    return (
      failureCode === USER_SIGNED_STORAGE_REASON_PREFIX ||
      [reason, failureReason].some(
        r =>
          typeof r === 'string' &&
          r.startsWith(USER_SIGNED_STORAGE_REASON_PREFIX),
      )
    )
  }
  return false
}

/**
 * The broker URL in Synapse's refusal, `USER_SIGNED_STORAGE: request credentials from <brokerUrl>`.
 */
export function getBrokerUrlFromRefusal(reason: string | undefined) {
  const match = reason?.match(
    /^USER_SIGNED_STORAGE:\s*request credentials from\s+(\S+)/,
  )
  return match?.[1]
}

/**
 * Gets temporary AWS credentials from the identity broker, signing in to the login service first if needed.
 * A login token the broker refuses (401), or one for another person than the Synapse token's (403
 * SYNAPSE_USER_MISMATCH, as when another user signed in to Synapse since), is discarded, and the request is tried
 * once more after a new sign-in, which is silent when the user has a session at the login service.
 */
export async function getUserSignedS3Credentials(
  brokerUrl: string,
  synapseAccessToken: string | undefined,
  request: BrokerCredentialsRequest,
  loginOptions?: GetLoginAccessTokenOptions,
): Promise<BrokerCredentials> {
  if (!synapseAccessToken) {
    throw new Error('Sign in to Synapse to use this storage location.')
  }
  const options = { synapseAccessToken, ...loginOptions }
  const loginToken = await getLoginAccessToken(brokerUrl, options)
  try {
    return await requestBrokerCredentials(
      brokerUrl,
      loginToken,
      synapseAccessToken,
      request,
    )
  } catch (e) {
    if (
      !isIdentityBrokerError(e) ||
      !(
        e.status === 401 ||
        (e.status === 403 && e.code === 'SYNAPSE_USER_MISMATCH')
      )
    ) {
      throw e
    }
    clearLoginTokens(await getIdentityBrokerConfig(brokerUrl))
    const newLoginToken = await getLoginAccessToken(brokerUrl, options)
    return requestBrokerCredentials(
      brokerUrl,
      newLoginToken,
      synapseAccessToken,
      request,
    )
  }
}

/**
 * The S3 encryption context that the data role's KMS permissions require.
 */
export function getUserSignedEncryptionContext(projectId: string) {
  return { synapseProjectId: projectId.replace(/^syn/i, '') }
}
