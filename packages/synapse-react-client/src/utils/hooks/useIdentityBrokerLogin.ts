import { getIdentityBrokerConfig } from '@/utils/identityBroker/IdentityBrokerClient'
import {
  completeLoginRedirectIfPresent,
  getLoginAccessToken,
  getStoredLoginTokens,
  isAccessTokenFresh,
  LoginMode,
  LoginRedirectInProgressError,
  LoginServiceError,
  signOutOfIdentityBroker,
} from '@/utils/identityBroker/IdentityBrokerLogin'
import { useCallback, useEffect, useState } from 'react'

export type UseIdentityBrokerLoginOptions = {
  /** The identity broker's base URL, from the storage location's upload destination */
  brokerUrl?: string
  mode?: LoginMode
  /**
   * If true (the default), signs in without showing anything on mount when the user has a session at the login
   * service, as after signing in to Synapse through it. Otherwise only `signIn` signs in.
   */
  signInSilentlyOnMount?: boolean
  /**
   * The user's Synapse access token. With it, the sign-in on mount also takes over the tokens of a password sign-in to
   * this Synapse session on Synapse's sign-in site.
   */
  synapseAccessToken?: string
  onSignInComplete?: () => void
  onError?: (err: unknown) => void
}

export type UseIdentityBrokerLoginReturn = {
  /* true while a sign-in, the completion of a redirect sign-in, or the silent sign-in on mount is pending */
  isLoading: boolean
  /* true iff this tab holds a login-service token for the broker that has not expired */
  isSignedIn: boolean
  /*
   * true once the sign-in on mount has ended without a token: the user has no session at the login service, and has
   * to sign in with signIn. Stays true after that sign-in, so a prompt for it can say that it worked.
   */
  needsSignIn: boolean
  signIn: () => void
  signOut: () => void
  errorMessage?: string
}

/**
 * Stateful hook for signing in to the login service that the identity broker trusts. On mount, it completes a redirect
 * sign-in when the page is the login service's redirect back (it carries a `code` and the `state` this tab sent), and
 * otherwise signs in silently if the user has a session at the login service. `needsSignIn` says when that found no
 * session, and the user has to sign in with `signIn`, which shows the login service.
 */
export default function useIdentityBrokerLogin(
  opts: UseIdentityBrokerLoginOptions,
): UseIdentityBrokerLoginReturn {
  const {
    brokerUrl,
    mode = 'popup',
    signInSilentlyOnMount = true,
    synapseAccessToken,
    onSignInComplete,
    onError,
  } = opts
  // Loading from the start, so that a caller showing a sign-in button only when not signed in does not flash it.
  const [isLoading, setIsLoading] = useState(Boolean(brokerUrl))
  const [isSignedIn, setIsSignedIn] = useState(false)
  const [needsSignIn, setNeedsSignIn] = useState(false)
  const [errorMessage, setErrorMessage] = useState<string | undefined>()

  const refreshIsSignedIn = useCallback(async () => {
    if (!brokerUrl) {
      setIsSignedIn(false)
      return
    }
    const config = await getIdentityBrokerConfig(brokerUrl)
    const signedIn = isAccessTokenFresh(getStoredLoginTokens(config))
    setIsSignedIn(signedIn)
    return signedIn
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
      .then(async completed => {
        if (completed && onSignInComplete) {
          onSignInComplete()
        }
        if (!completed && signInSilentlyOnMount) {
          try {
            // A stored or refreshed token, or one from the login service's session; never shows anything.
            await getLoginAccessToken(brokerUrl, {
              interactive: false,
              synapseAccessToken,
            })
          } catch (e) {
            if (
              !(e instanceof LoginServiceError && e.code === 'LOGIN_REQUIRED')
            ) {
              throw e
            }
            // No session at the login service: the user signs in with signIn.
          }
        }
        if (!(await refreshIsSignedIn())) {
          setNeedsSignIn(true)
        }
      })
      .catch(err => {
        setNeedsSignIn(true)
        handleError(err)
      })
      .finally(() => setIsLoading(false))
    // Only on mount (and when the broker or the Synapse session changes): the redirect's code is in the URL the page
    // loaded with.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [brokerUrl, synapseAccessToken])

  const signIn = useCallback(() => {
    if (!brokerUrl) {
      return
    }
    setErrorMessage(undefined)
    setIsLoading(true)
    // After a silent sign-in on mount found no session, show the login service right away, while the click still
    // allows a popup.
    getLoginAccessToken(brokerUrl, { mode, silent: !signInSilentlyOnMount })
      .then(() => {
        setIsSignedIn(true)
        if (onSignInComplete) {
          onSignInComplete()
        }
      })
      .catch(handleError)
      .finally(() => setIsLoading(false))
  }, [brokerUrl, handleError, mode, onSignInComplete, signInSilentlyOnMount])

  const signOut = useCallback(() => {
    if (!brokerUrl) {
      return
    }
    signOutOfIdentityBroker(brokerUrl)
      .then(() => setIsSignedIn(false))
      .catch(handleError)
  }, [brokerUrl, handleError])

  return { isLoading, isSignedIn, needsSignIn, signIn, signOut, errorMessage }
}
