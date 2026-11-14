import { getIdentityBrokerConfig } from '@/utils/identityBroker/IdentityBrokerClient'
import {
  completeLoginRedirectIfPresent,
  getLoginAccessToken,
  getStoredLoginTokens,
  isAccessTokenFresh,
  LoginMode,
  LoginRedirectInProgressError,
  signOutOfIdentityBroker,
} from '@/utils/identityBroker/IdentityBrokerLogin'
import { useCallback, useEffect, useState } from 'react'

export type UseIdentityBrokerLoginOptions = {
  /** The identity broker's base URL, from the storage location's upload destination */
  brokerUrl?: string
  mode?: LoginMode
  onSignInComplete?: () => void
  onError?: (err: unknown) => void
}

export type UseIdentityBrokerLoginReturn = {
  /* true while a sign-in, or the completion of a redirect sign-in, is pending */
  isLoading: boolean
  /* true iff this tab holds a login-service token for the broker that has not expired */
  isSignedIn: boolean
  signIn: () => void
  signOut: () => void
  errorMessage?: string
}

/**
 * Stateful hook for signing in to the login service that the identity broker trusts. When the page is the login
 * service's redirect back (it carries a `code` and the `state` this tab sent), the sign-in is completed on mount.
 */
export default function useIdentityBrokerLogin(
  opts: UseIdentityBrokerLoginOptions,
): UseIdentityBrokerLoginReturn {
  const { brokerUrl, mode = 'popup', onSignInComplete, onError } = opts
  const [isLoading, setIsLoading] = useState(false)
  const [isSignedIn, setIsSignedIn] = useState(false)
  const [errorMessage, setErrorMessage] = useState<string | undefined>()

  const refreshIsSignedIn = useCallback(async () => {
    if (!brokerUrl) {
      setIsSignedIn(false)
      return
    }
    const config = await getIdentityBrokerConfig(brokerUrl)
    setIsSignedIn(isAccessTokenFresh(getStoredLoginTokens(config)))
  }, [brokerUrl])

  const handleError = useCallback(
    (err: unknown) => {
      if (err instanceof LoginRedirectInProgressError) {
        return
      }
      console.error('Error signing in to the login service: ', err)
      setErrorMessage((err as Error).message)
      if (onError) {
        onError(err)
      }
    },
    [onError],
  )

  useEffect(() => {
    if (!brokerUrl) {
      return
    }
    setIsLoading(true)
    completeLoginRedirectIfPresent()
      .then(completed => {
        if (completed && onSignInComplete) {
          onSignInComplete()
        }
        return refreshIsSignedIn()
      })
      .catch(handleError)
      .finally(() => setIsLoading(false))
    // Only on mount (and when the broker changes): the redirect's code is in the URL the page loaded with.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [brokerUrl])

  const signIn = useCallback(() => {
    if (!brokerUrl) {
      return
    }
    setErrorMessage(undefined)
    setIsLoading(true)
    getLoginAccessToken(brokerUrl, { mode })
      .then(() => {
        setIsSignedIn(true)
        if (onSignInComplete) {
          onSignInComplete()
        }
      })
      .catch(handleError)
      .finally(() => setIsLoading(false))
  }, [brokerUrl, handleError, mode, onSignInComplete])

  const signOut = useCallback(() => {
    if (!brokerUrl) {
      return
    }
    signOutOfIdentityBroker(brokerUrl)
      .then(() => setIsSignedIn(false))
      .catch(handleError)
  }, [brokerUrl, handleError])

  return { isLoading, isSignedIn, signIn, signOut, errorMessage }
}
