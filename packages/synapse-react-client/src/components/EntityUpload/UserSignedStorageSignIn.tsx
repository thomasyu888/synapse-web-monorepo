import { useSynapseContext } from '@/utils/context/SynapseContext'
import useIdentityBrokerLogin from '@/utils/hooks/useIdentityBrokerLogin'
import { asUserSignedS3UploadDestination } from '@/utils/identityBroker/UserSignedS3'
import { Alert, Button, Stack, Typography } from '@mui/material'
import { UploadDestination } from '@sage-bionetworks/synapse-client'

type UserSignedStorageSignInProps = {
  uploadDestination?: UploadDestination
}

/**
 * For storage that the user signs for with their own AWS identity: signs in to the login service the identity broker
 * trusts without showing anything when the user has a session there (they signed in to Synapse through it), and shows
 * a button to sign in only when they do not. Signing in from the button keeps the sign-in popup tied to a click, so
 * the browser does not block it.
 */
export function UserSignedStorageSignIn(props: UserSignedStorageSignInProps) {
  const { uploadDestination } = props
  const { accessToken } = useSynapseContext()
  const brokerUrl =
    asUserSignedS3UploadDestination(uploadDestination)?.brokerUrl
  const { isLoading, isSignedIn, needsSignIn, signIn, errorMessage } =
    useIdentityBrokerLogin({ brokerUrl, synapseAccessToken: accessToken })

  // Nothing to show while signing in silently, nor when that worked: only when the user has to sign in themselves.
  if (!brokerUrl || (!needsSignIn && !errorMessage)) {
    return <></>
  }

  return (
    <Stack sx={{ gap: 1.5, mb: 3 }}>
      <Typography>
        Files here are written and read with your own AWS identity. Synapse
        never handles your AWS credentials.
      </Typography>
      {isSignedIn ? (
        <Typography variant={'smallText1'}>
          You are signed in to the login service.
        </Typography>
      ) : (
        <Button
          variant={'outlined'}
          onClick={signIn}
          disabled={isLoading}
          sx={{ alignSelf: 'flex-start' }}
        >
          Sign in to the login service
        </Button>
      )}
      {errorMessage && <Alert severity={'error'}>{errorMessage}</Alert>}
    </Stack>
  )
}
