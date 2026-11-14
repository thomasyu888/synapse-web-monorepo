import { displayToast } from '@/components/ToastMessage/ToastMessage'
import { getFiles } from '@/synapse-client'
import { useSynapseContext } from '@/utils/context/SynapseContext'
import { downloadUserSignedFile } from '@/utils/identityBroker/downloadUserSignedFile'
import { isIdentityBrokerError } from '@/utils/identityBroker/IdentityBrokerClient'
import {
  LoginRedirectInProgressError,
  LoginServiceError,
} from '@/utils/identityBroker/IdentityBrokerLogin'
import { isUserSignedStorageRefusal } from '@/utils/identityBroker/UserSignedS3'
import {
  BatchFileRequest,
  BatchFileResult,
  FileHandleAssociateType,
  FileHandleAssociation,
} from '@sage-bionetworks/synapse-types'
import UAParser from 'ua-parser-js'

type DirectDownloadHandlerProps = {
  fileHandleId: string
  associatedObjectId: string
  associatedObjectType: FileHandleAssociateType
}

/**
 * Returns a 'downloadFile' function that fetches a presigned URL for a file
 * handle and opens it in the browser to trigger a direct download.
 *
 * To bypass Safari's popup blocker, this function must be invoked
 * within a user-triggered event handler (ex, inside an onClick callback).
 */
export function useDirectDownloadHandler() {
  const { accessToken } = useSynapseContext()

  const downloadFile = async ({
    fileHandleId,
    associatedObjectId,
    associatedObjectType,
  }: DirectDownloadHandlerProps) => {
    // SWC-5907: opening in the file must be strictly done in the same click event process (Safari only).
    // https://stackoverflow.com/questions/6628949/window-open-popup-getting-blocked-during-click-event
    const parser = new UAParser()
    const isSafari = parser.getBrowser().name == 'Safari'
    let safariDownloadWindow: Window | null = null

    if (isSafari) {
      safariDownloadWindow = window.open(
        '',
        'Safari Download',
        'toolbar=no,location=no,directories=no,status=no,menubar=no,scrollbars=yes,resizable=yes,popup,width=600,height=200',
      )
      safariDownloadWindow!.document.body.innerHTML =
        'Downloading file on Safari...'
    }

    try {
      const fileHandleAssociation: FileHandleAssociation = {
        fileHandleId,
        associateObjectId: associatedObjectId,
        associateObjectType: associatedObjectType,
      }

      const batchFileRequest: BatchFileRequest = {
        includeFileHandles: true,
        includePreSignedURLs: true,
        includePreviewPreSignedURLs: false,
        requestedFiles: [fileHandleAssociation],
      }

      let response: BatchFileResult | undefined
      let refusalReason: string | undefined
      try {
        response = await getFiles(batchFileRequest, accessToken)
      } catch (e) {
        if (!isUserSignedStorageRefusal(e)) {
          throw e
        }
        refusalReason = (e as { reason?: string }).reason
      }
      const fileResult = response?.requestedFiles[0]
      const preSignedURL = fileResult?.preSignedURL

      if (!preSignedURL) {
        // Synapse never presigns files in user-signed storage; the browser signs the download with the user's own
        // credentials instead.
        safariDownloadWindow?.close()
        const downloaded =
          (refusalReason != null ||
            isUserSignedStorageRefusal(fileResult) ||
            fileResult?.fileHandle != null) &&
          (await downloadUserSignedFile({
            fileHandleAssociation,
            accessToken,
            fileHandle: fileResult?.fileHandle,
            refusalReason: refusalReason ?? fileResult?.failureReason,
          }))
        if (!downloaded) {
          console.log('Failed to get file download link')
        }
      } else if (isSafari && safariDownloadWindow) {
        safariDownloadWindow.location = preSignedURL
        setTimeout(() => {
          if (safariDownloadWindow) {
            safariDownloadWindow.close()
          }
        }, 10000)
      } else {
        window.open(preSignedURL)
      }
    } catch (e) {
      safariDownloadWindow?.close()
      if (
        isIdentityBrokerError(e) ||
        (e instanceof LoginServiceError &&
          !(e instanceof LoginRedirectInProgressError))
      ) {
        displayToast(e.message, 'danger', { title: 'Download failed' })
      }
      console.log('Failed to get file download link: ', e)
    }
  }
  return { downloadFile }
}
