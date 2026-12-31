import { Typography } from '@mui/material'
import type { ReactNode } from 'react'
import { SignInPrompt } from 'synapse-react-client/components/error/ErrorBanner'
import { SynapseSpinner } from 'synapse-react-client/components/LoadingScreen/LoadingScreen'
import { useApplicationSessionContext } from 'synapse-react-client/utils/AppUtils/session/ApplicationSessionContext'
import { useSynapseContext } from 'synapse-react-client/utils/context/index'

type SignedInProps = {
  children: (accessToken: string) => ReactNode
}

/** Shows `children` to a signed-in user, with their access token, and a sign-in prompt to anyone else */
export function SignedIn({ children }: SignedInProps) {
  const { hasInitializedSession } = useApplicationSessionContext()
  // Anonymous visitors also have an access token, so check that the user is signed in
  const { accessToken, isAuthenticated } = useSynapseContext()

  if (!hasInitializedSession) {
    return <SynapseSpinner />
  }
  if (!isAuthenticated || !accessToken) {
    // SignInPrompt is inline text, so a paragraph keeps it on one line in a flex layout
    return (
      <Typography variant="body1">
        <SignInPrompt />
      </Typography>
    )
  }
  return children(accessToken)
}
