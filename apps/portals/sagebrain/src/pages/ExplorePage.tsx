import { Button, Stack } from '@mui/material'
import { SectionLayout } from '@sage-bionetworks/synapse-portal-framework/components/SectionLayout'
import { mergeMeta } from '@sage-bionetworks/synapse-portal-framework/utils/mergeMeta'
import { lazy, Suspense } from 'react'
import {
  Link,
  type MetaArgs,
  type MetaDescriptor,
  useSearchParams,
} from 'react-router'
import { SynapseSpinner } from 'synapse-react-client/components/LoadingScreen/LoadingScreen'
import { SignedIn } from '@/components/SignedIn'
import { ENTITY_SEARCH_PARAM, getExplorePath } from '@/config/routeConstants'
import { isIri } from '@/explore/exploreQueries'
import {
  EXAMPLE_INDIVIDUAL_ID,
  EXAMPLE_INDIVIDUAL_IRI,
} from '@/useCases/queries'

// Reactodia adds its styles to the document when it is imported, so it can't load in the prerender
const GraphExplorer = lazy(() => import('@/components/explore/GraphExplorer'))

export function meta(args: MetaArgs): MetaDescriptor[] {
  return mergeMeta(args, [
    { title: `Explore | ${import.meta.env.VITE_PORTAL_NAME}` },
  ])
}

export default function ExplorePage() {
  const [searchParams] = useSearchParams()
  const entity = searchParams.get(ENTITY_SEARCH_PARAM)
  const rootIri = entity && isIri(entity) ? entity : undefined

  return (
    <SectionLayout
      title="Explore the graph"
      subtitle={
        rootIri
          ? 'Select an entity and open its connections to see what it links to, then add the ones you want to the canvas.'
          : 'Each box is a type of entity, with how many each source has, added up. Select one and open its connections to see its subtypes or its entities. Relationships come from a sample, so a rare one may be missing.'
      }
    >
      <Stack spacing={2} sx={{ width: '100%' }}>
        <Button
          component={Link}
          to={getExplorePath(rootIri ? undefined : EXAMPLE_INDIVIDUAL_IRI)}
          sx={{ alignSelf: 'flex-start' }}
        >
          {rootIri
            ? 'See the whole graph'
            : `Start from patient ${EXAMPLE_INDIVIDUAL_ID}`}
        </Button>
        <SignedIn>
          {accessToken => (
            <Suspense fallback={<SynapseSpinner />}>
              {/* A new starting point starts a new exploration */}
              <GraphExplorer
                key={rootIri ?? ''}
                rootIri={rootIri}
                accessToken={accessToken}
              />
            </Suspense>
          )}
        </SignedIn>
      </Stack>
    </SectionLayout>
  )
}
