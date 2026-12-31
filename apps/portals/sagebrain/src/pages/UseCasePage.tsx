import ArrowBackIcon from '@mui/icons-material/ArrowBack'
import ArrowForwardIcon from '@mui/icons-material/ArrowForward'
import { Button, Stack } from '@mui/material'
import { SectionLayout } from '@sage-bionetworks/synapse-portal-framework/components/SectionLayout'
import ErrorPage from '@sage-bionetworks/synapse-portal-framework/pages/ErrorPage'
import { Link, useParams } from 'react-router'
import { ExampleCard } from '@/components/ExampleCard'
import { SignedIn } from '@/components/SignedIn'
import { getAskPath, getUseCasePath } from '@/config/routeConstants'
import { USE_CASES } from '@/useCases/useCases'

export default function UseCasePage() {
  const { slug } = useParams()
  const index = USE_CASES.findIndex(useCase => useCase.slug === slug)
  if (index < 0) {
    return <ErrorPage />
  }
  const useCase = USE_CASES[index]
  // The use cases are in tour order, so Back and Next walk the guided tour
  const previousUseCase = USE_CASES[index - 1]
  const nextUseCase = USE_CASES[index + 1]

  return (
    <SectionLayout title={useCase.title} subtitle={useCase.summary}>
      <Stack spacing={3}>
        <SignedIn>
          {accessToken => (
            <Stack spacing={3}>
              {useCase.examples.map(example => (
                <ExampleCard
                  key={example.id}
                  example={example}
                  accessToken={accessToken}
                />
              ))}
            </Stack>
          )}
        </SignedIn>
        <Button
          component={Link}
          to={getAskPath(useCase.askPrompt)}
          variant="outlined"
          sx={{ alignSelf: 'flex-start' }}
        >
          Ask your own question
        </Button>
        <Stack component="nav" aria-label="Query examples" direction="row">
          {previousUseCase && (
            <Button
              component={Link}
              to={getUseCasePath(previousUseCase.slug)}
              startIcon={<ArrowBackIcon />}
            >
              {previousUseCase.title}
            </Button>
          )}
          {nextUseCase && (
            <Button
              component={Link}
              to={getUseCasePath(nextUseCase.slug)}
              endIcon={<ArrowForwardIcon />}
              sx={{ ml: 'auto' }}
            >
              {nextUseCase.title}
            </Button>
          )}
        </Stack>
      </Stack>
    </SectionLayout>
  )
}
